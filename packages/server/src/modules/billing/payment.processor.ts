/**
 * Secure Payment Processor (Flutterwave-only active provider)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 9.8, Section 9.10, FR-089, FR-090, AR-05, AR-51, AR-54, AR-57
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/security-and-access.md
 */

import {
  PrismaClient as ShardPrismaClient,
  PaymentStatus,
  SubscriptionStatus,
  PaymentPurpose,
  LedgerKind,
  PlanTier,
  QuoteEffective,
} from '../../db/generated/shard/index.js';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import { getShard0Client, getShard1Client } from '../../db/client.js';
import {
  IFlutterwaveClient,
  FlutterwaveClient,
  evaluateVerificationInvariants,
  VerificationResult,
} from './flutterwave.client.js';
import { ProviderTransactionClaimService } from './provider-transaction-claim.service.js';
import { FlutterwaveProvider } from './flutterwave.provider.js';
import { LedgerService } from './ledger.service.js';
import {
  calculateMonthlyTotal,
  calculateSeatLimit,
  computeNextBillingPeriod,
} from './proration.engine.js';
import { BILLING_PLANS } from './billing.constants.js';
import {
  NotificationService,
  defaultNotificationService,
} from '../notifications/notification.service.js';
import {
  countPendingInviteSeats,
  countUsedSeats,
} from '../teams/subscription.policy.js';
import { evaluateSeatCapacity } from './seat-capacity.js';
import { BillingLifecycleService } from './billing.lifecycle.service.js';

/**
 * Credit allocation resolution result.
 */
interface CreditResolution {
  valid: boolean;
  creditToConsume: number;
  failureCode?: string;
}

export interface PaymentProcessorDependencies {
  flutterwaveClient?: IFlutterwaveClient;
  shard0Client?: ShardPrismaClient | null;
  shard1Client?: ShardPrismaClient | null;
  getShardClientForTeam?: (teamId: string) => ShardPrismaClient | null;
  claimService?: ProviderTransactionClaimService;
  notificationService?: NotificationService;
  ownerCountsAsSeat?: boolean;
}

export interface ProcessPaymentOptions {
  providerReference?: string;
  paymentAttemptId?: string;
  flwTransactionId?: string | number;
  providerTransactionId?: string;
  preVerifiedResult?: VerificationResult;
}

export type PaymentProcessorStatus =
  | 'ACTIVATED'
  | 'ALREADY_SUCCEEDED'
  | 'HELD_FOR_RECONCILIATION'
  | 'VERIFICATION_FAILED'
  | 'UNRESOLVED'
  | 'INTEGRITY_ERROR';

export interface ProcessPaymentResult {
  status: PaymentProcessorStatus;
  attemptId?: string;
  subscriptionId?: string;
  teamId?: string;
  shardIndex?: ShardIndex;
  failureCode?: string;
  reason?: string;
}

interface ResolvedAttemptContext {
  shardClient: ShardPrismaClient;
  shardIndex: ShardIndex;
  attempt: any;
}

interface CreditResolution {
  valid: boolean;
  creditToConsume: number;
  failureCode?: string;
}

export class PaymentProcessor {
  private readonly flwClient: IFlutterwaveClient;
  private readonly shard0: ShardPrismaClient | null;
  private readonly shard1: ShardPrismaClient | null;
  private readonly customShardResolver?: (teamId: string) => ShardPrismaClient | null;
  private readonly claimService: ProviderTransactionClaimService;
  private readonly notificationService: NotificationService;
  private readonly ownerCountsAsSeat: boolean;
  private readonly lifecycleService: BillingLifecycleService;

  constructor(deps?: PaymentProcessorDependencies) {
    this.flwClient = deps?.flutterwaveClient ?? new FlutterwaveClient();
    this.shard0 = deps?.shard0Client !== undefined ? deps.shard0Client : getShard0Client();
    this.shard1 = deps?.shard1Client !== undefined ? deps.shard1Client : getShard1Client();
    this.customShardResolver = deps?.getShardClientForTeam;
    this.claimService = deps?.claimService ?? new ProviderTransactionClaimService();
    this.notificationService = deps?.notificationService ?? defaultNotificationService;
    // Keep the existing default (OQ-06 configurable by dependency injection).
    this.ownerCountsAsSeat = deps?.ownerCountsAsSeat ?? true;
    this.lifecycleService = new BillingLifecycleService({
      notificationService: this.notificationService,
      ownerCountsAsSeat: this.ownerCountsAsSeat,
    });
  }

  /**
   * Authoritatively resolves a payment attempt across Shard 0 and Shard 1.
   * Guarantees bounded lookup and requires exactly one match.
   */
  async resolveAttemptAcrossShards(
    identifier: { providerReference?: string; paymentAttemptId?: string }
  ): Promise<{ found: true; context: ResolvedAttemptContext } | { found: false; result: ProcessPaymentResult }> {
    const { providerReference, paymentAttemptId } = identifier;
    if (!providerReference && !paymentAttemptId) {
      return {
        found: false,
        result: { status: 'UNRESOLVED', failureCode: 'MISSING_IDENTIFIER', reason: 'No reference or ID provided' },
      };
    }

    const shards: Array<{ index: ShardIndex; client: ShardPrismaClient | null }> = [
      { index: 0, client: this.shard0 },
      { index: 1, client: this.shard1 },
    ];

    const matches: Array<{ index: ShardIndex; client: ShardPrismaClient; attempt: any }> = [];

    for (const s of shards) {
      if (!s.client) continue;
      try {
        const where: any = {};
        if (providerReference) {
          where.providerReference = providerReference;
        } else if (paymentAttemptId) {
          where.id = paymentAttemptId;
        }
        const attempt = await s.client.paymentAttempt.findUnique({ where });
        if (attempt) {
          matches.push({ index: s.index, client: s.client, attempt });
        }
      } catch (err: any) {
        // Shard lookup error
      }
    }

    if (matches.length === 0) {
      return {
        found: false,
        result: {
          status: 'UNRESOLVED',
          failureCode: 'ATTEMPT_NOT_FOUND',
          reason: `Payment attempt not found across shards: ref=${providerReference || 'N/A'}, id=${paymentAttemptId || 'N/A'}`,
        },
      };
    }

    if (matches.length > 1) {
      return {
        found: false,
        result: {
          status: 'INTEGRITY_ERROR',
          failureCode: 'CROSS_SHARD_DUPLICATE_REFERENCE',
          reason: `Payment attempt matched in multiple shards simultaneously: ref=${providerReference || 'N/A'}`,
        },
      };
    }

    const match = matches[0];
    const expectedShard = resolveTeamShard(match.attempt.teamId);
    if (expectedShard !== match.index) {
      return {
        found: false,
        result: {
          status: 'INTEGRITY_ERROR',
          failureCode: 'SHARD_ROUTING_MISMATCH',
          reason: `Attempt team ${match.attempt.teamId} routes to shard ${expectedShard}, but attempt was found on shard ${match.index}`,
        },
      };
    }

    return {
      found: true,
      context: {
        shardClient: match.client,
        shardIndex: match.index,
        attempt: match.attempt,
      },
    };
  }

  /**
   * Safely classifies store-credit allocation for an attempt enforcing invariant financial balancing.
   * Invariant for eligible full-period payments:
   *   amountCents + appliedCreditCents === originalAuthorizedGrossCents
   *
   * Enforces:
   * 1. Full cash amount with zero credit and matching authorized gross: allow.
   * 2. Cash plus explicitly recorded credit exactly matching authorized gross: allow only when available ledger credit is sufficient.
   * 3. Cash plus credit below authorized gross: hold for reconciliation (AMBIGUOUS_HISTORICAL_CREDIT).
   * 4. Cash plus credit above authorized gross: hold for reconciliation (OVER_ALLOCATED_CREDIT).
   * 5. Missing or ambiguous original authorized gross: hold for reconciliation (MISSING_AUTHORIZED_GROSS).
   * 6. Negative or invalid monetary values: reject financial application (INVALID_MONETARY_VALUE).
   * 7. Historical attempts with unrecorded credit or deployment-window defaults: hold rather than reconstruct speculatively.
   * 8. Proration charge: preserve quote-specific verification and zero mid-cycle credit.
   */
  private async determineCreditAllocation(
    attempt: any,
    subscription: any,
    currentLedgerCredit: number,
    tx: any
  ): Promise<CreditResolution> {
    const cashCents = attempt.amountCents;
    const recordedCreditCents = attempt.appliedCreditCents ?? 0;

    // 1. Negative or non-integer monetary values
    if (
      typeof cashCents !== 'number' ||
      !Number.isInteger(cashCents) ||
      cashCents < 0 ||
      typeof recordedCreditCents !== 'number' ||
      !Number.isInteger(recordedCreditCents) ||
      recordedCreditCents < 0
    ) {
      return { valid: false, creditToConsume: 0, failureCode: 'INVALID_MONETARY_VALUE' };
    }

    // 2. Proration charge: Preserve quote-specific verification and forbid mid-cycle credit consumption
    if (attempt.purpose === PaymentPurpose.PRORATION_CHARGE) {
      if (recordedCreditCents !== 0) {
        return { valid: false, creditToConsume: 0, failureCode: 'UNEXPECTED_PRORATION_CREDIT' };
      }
      return { valid: true, creditToConsume: 0 };
    }

    // 3. Establish originalAuthorizedGrossCents from immutable or persisted reservation evidence
    let originalAuthorizedGrossCents: number | null = null;

    // Source A: Linked billing quote
    if (attempt.quoteId && tx?.billingQuote) {
      try {
        const quote = await tx.billingQuote.findUnique({
          where: { id: attempt.quoteId },
        });
        if (quote && typeof quote.chargeNowCents === 'number' && quote.chargeNowCents > 0) {
          originalAuthorizedGrossCents = quote.chargeNowCents + (quote.creditCents ?? 0);
        }
      } catch {
        // Fallback to attempt attributes
      }
    }

    // Source B: Target plan tier and extra seats persisted directly on PaymentAttempt
    if (originalAuthorizedGrossCents === null) {
      const planTier = attempt.targetPlanTier;
      const extraSeats = attempt.targetExtraSeats ?? 0;
      if (planTier && BILLING_PLANS[planTier as PlanTier] && extraSeats >= 0) {
        originalAuthorizedGrossCents = calculateMonthlyTotal(planTier as PlanTier, extraSeats);
      }
    }

    // Source C: For renewals and retries, check scheduled plan changes first, then current subscription plan
    if (
      originalAuthorizedGrossCents === null &&
      (attempt.purpose === PaymentPurpose.RENEWAL || attempt.purpose === PaymentPurpose.RENEWAL_RETRY)
    ) {
      let isDowngradeEligible = true;
      if (attempt.purpose === PaymentPurpose.RENEWAL && subscription?.pendingPlanTier) {
        try {
          if (tx?.membership?.findMany) {
            const [memberships, invites] = await Promise.all([
              tx.membership.findMany({ where: { teamId: subscription.teamId } }),
              tx.invite?.findMany
                ? tx.invite.findMany({ where: { teamId: subscription.teamId, status: 'PENDING' } })
                : Promise.resolve([]),
            ]);
            const seatsInUse = countUsedSeats(memberships, true) + countPendingInviteSeats(invites);
            const targetLimit = calculateSeatLimit(
              subscription.pendingPlanTier as PlanTier,
              subscription.pendingExtraSeats ?? 0
            );
            if (seatsInUse > targetLimit) {
              isDowngradeEligible = false;
            }
          }
        } catch {
          // If capacity check encounters error, fall back to current plan
        }
      }

      const planTier =
        (attempt.purpose === PaymentPurpose.RENEWAL && subscription?.pendingPlanTier && isDowngradeEligible)
          ? subscription.pendingPlanTier
          : subscription?.planTier;
      const extraSeats =
        (attempt.purpose === PaymentPurpose.RENEWAL && subscription?.pendingExtraSeats !== null && subscription?.pendingExtraSeats !== undefined && isDowngradeEligible)
          ? subscription.pendingExtraSeats
          : (subscription?.extraSeats ?? 0);

      if (planTier && BILLING_PLANS[planTier as PlanTier] && extraSeats >= 0) {
        originalAuthorizedGrossCents = calculateMonthlyTotal(planTier as PlanTier, extraSeats);
      }
    }

    // Source D: Missing or ambiguous authorized gross
    if (originalAuthorizedGrossCents === null || originalAuthorizedGrossCents <= 0) {
      return { valid: false, creditToConsume: 0, failureCode: 'MISSING_AUTHORIZED_GROSS' };
    }

    // 4. Invariant financial balancing: amountCents + appliedCreditCents === originalAuthorizedGrossCents
    const totalAllocatedCents = cashCents + recordedCreditCents;

    // Under-allocated: covers historical attempts with unrecorded credit, deployment-window defaults, and partial payments
    if (totalAllocatedCents < originalAuthorizedGrossCents) {
      return { valid: false, creditToConsume: 0, failureCode: 'AMBIGUOUS_HISTORICAL_CREDIT' };
    }

    // Over-allocated credit/cash
    if (totalAllocatedCents > originalAuthorizedGrossCents) {
      return { valid: false, creditToConsume: 0, failureCode: 'OVER_ALLOCATED_CREDIT' };
    }

    // Exact match: totalAllocatedCents === originalAuthorizedGrossCents
    if (recordedCreditCents === 0) {
      // Full cash payment with zero credit
      return { valid: true, creditToConsume: 0 };
    }

    // Explicit cash + credit split: verify available ledger credit is sufficient
    if (currentLedgerCredit < recordedCreditCents) {
      return { valid: false, creditToConsume: 0, failureCode: 'INSUFFICIENT_STORE_CREDIT' };
    }

    return { valid: true, creditToConsume: recordedCreditCents };
  }

  /**
   * Main entrypoint: Processes and authoritatively applies a payment.
   */
  async processPayment(options: ProcessPaymentOptions): Promise<ProcessPaymentResult> {
    // 1. Resolve Shard and Attempt
    const resolution = await this.resolveAttemptAcrossShards(options);
    if (!resolution.found) {
      return resolution.result;
    }

    const { shardClient, shardIndex, attempt: initialAttempt } = resolution.context;
    const teamId = initialAttempt.teamId;

    // 2. Early Idempotency Check
    if (initialAttempt.status === PaymentStatus.SUCCEEDED) {
      return {
        status: 'ALREADY_SUCCEEDED',
        attemptId: initialAttempt.id,
        subscriptionId: initialAttempt.subscriptionId,
        teamId,
        shardIndex,
      };
    }

    // 3. Independent Flutterwave verification (OUTSIDE database transactions)
    let verification: VerificationResult;

    if (options.preVerifiedResult) {
      verification = options.preVerifiedResult;
    } else {
      try {
        let flwResponse;
        if (options.flwTransactionId) {
          flwResponse = await this.flwClient.verifyTransaction(options.flwTransactionId);
        } else {
          flwResponse = await this.flwClient.verifyTransactionByReference(initialAttempt.providerReference);
        }

        verification = evaluateVerificationInvariants(
          {
            expectedReference: initialAttempt.providerReference,
            expectedAmountCents: initialAttempt.amountCents,
            expectedCurrency: 'USD',
          },
          flwResponse.data
        );
      } catch (err: any) {
        if (err?.code === 'NO_TRANSACTION_FOUND' || err?.message?.toLowerCase().includes('no transaction found')) {
          return {
            status: 'VERIFICATION_FAILED',
            attemptId: initialAttempt.id,
            teamId,
            shardIndex,
            failureCode: 'NO_TRANSACTION_FOUND',
            reason: 'No completed transaction found with payment provider for reference',
          };
        }
        if (err?.code === 'PROVIDER_AUTH_ERROR') {
          console.error(`[PAYMENT_PROCESSOR_CRITICAL] Flutterwave API authentication error for attempt ${initialAttempt.id}: ${err?.message}`);
          return {
            status: 'VERIFICATION_FAILED',
            attemptId: initialAttempt.id,
            teamId,
            shardIndex,
            failureCode: 'PROVIDER_AUTH_ERROR',
            reason: 'Payment provider authentication error; please verify server provider credentials',
          };
        }
        if (err?.code === 'PROVIDER_RATE_LIMITED') {
          return {
            status: 'VERIFICATION_FAILED',
            attemptId: initialAttempt.id,
            teamId,
            shardIndex,
            failureCode: 'PROVIDER_RATE_LIMITED',
            reason: 'Payment provider rate limit exceeded; retry shortly',
          };
        }
        // Network failure or upstream provider timeout: preserve recoverable state
        return {
          status: 'VERIFICATION_FAILED',
          attemptId: initialAttempt.id,
          teamId,
          shardIndex,
          failureCode: 'PROVIDER_TIMEOUT',
          reason: err?.message || 'Flutterwave verification call failed or timed out',
        };
      }
    }

    // Handle verification failures
    if (!verification.valid) {
      const failureCode = verification.failureCode || 'TRANSACTION_NOT_SUCCESSFUL';

      // Persist failure status safely without activating subscription
      try {
        await shardClient.paymentAttempt.update({
          where: { id: initialAttempt.id },
          data: {
            status:
              failureCode === 'AMOUNT_MISMATCH_UNDERPAYMENT' || failureCode === 'AMOUNT_MISMATCH_OVERPAYMENT'
                ? PaymentStatus.AMOUNT_MISMATCH
                : initialAttempt.status,
            failureCode,
            providerTransactionId: verification.providerTransactionId || null,
            providerCurrency: verification.providerCurrency || null,
          },
        });
      } catch {
        // Safe logging
      }

      // INT-2B: definitive renewal/retry failure moves subscription to PAST_DUE + grace.
      // Ambiguous provider states and reconciliation holds are excluded.
      const definitiveRenewalFailure =
        (initialAttempt.purpose === PaymentPurpose.RENEWAL ||
          initialAttempt.purpose === PaymentPurpose.RENEWAL_RETRY) &&
        failureCode !== 'AMOUNT_MISMATCH_OVERPAYMENT' &&
        failureCode !== 'AMOUNT_MISMATCH_UNDERPAYMENT';
      if (definitiveRenewalFailure) {
        try {
          await shardClient.$transaction(async (tx: any) => {
            if (typeof tx.$queryRaw === 'function') {
              await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
            }
            const currentAttempt = await tx.paymentAttempt.findUnique({ where: { id: initialAttempt.id } });
            const sub = await tx.subscription.findUnique({ where: { teamId } });
            if (!currentAttempt || !sub) return;
            if (
              currentAttempt.status === PaymentStatus.SUCCEEDED ||
              currentAttempt.status === PaymentStatus.AMOUNT_MISMATCH ||
              currentAttempt.status === PaymentStatus.HELD_FOR_RECONCILIATION
            ) {
              return;
            }
            const periodEnd = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : this.lifecycleService.getNow();
            await this.lifecycleService.markPastDueAtDeadlineTx(tx, teamId, sub, periodEnd, {
              reason: `Renewal payment definitively failed: ${failureCode}`,
              paymentAttemptId: currentAttempt.id,
            });
          });
        } catch (err) {
          console.warn('[PAYMENT_PROCESSOR] Failed to apply definitive renewal failure lifecycle', err);
        }
      }

      return {
        status:
          failureCode === 'AMOUNT_MISMATCH_OVERPAYMENT'
            ? 'HELD_FOR_RECONCILIATION'
            : 'VERIFICATION_FAILED',
        attemptId: initialAttempt.id,
        teamId,
        shardIndex,
        failureCode,
        reason: `Verification invariants failed: ${failureCode}`,
      };
    }

    // 4. ATOMIC FINANCIAL TRANSACTION WITH TEAM ROW LOCK
    const pendingBillingIntents: unknown[] = [];
    const txResult: ProcessPaymentResult = await shardClient.$transaction(
      async (tx): Promise<ProcessPaymentResult> => {
      // Step A: Acquire exclusive row lock on Team
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
      }

      // Step B: Re-read PaymentAttempt inside the locked transaction
      const attempt = await tx.paymentAttempt.findUnique({
        where: { id: initialAttempt.id },
      });

      if (!attempt) {
        throw new Error(`PAYMENT_ATTEMPT_LOST: ${initialAttempt.id}`);
      }

      // Step C: Idempotency Re-check under lock
      if (attempt.status === PaymentStatus.SUCCEEDED) {
        return {
          status: 'ALREADY_SUCCEEDED',
          attemptId: attempt.id,
          subscriptionId: attempt.subscriptionId,
          teamId,
          shardIndex,
        };
      }

      // Step D: Re-read Subscription under lock
      const subscription = await tx.subscription.findUnique({
        where: { teamId },
      });

      if (!subscription) {
        throw new Error(`SUBSCRIPTION_NOT_FOUND: Team ${teamId}`);
      }

      // Step E: Mandatory Canonical Transaction Identity & Global Claim Registry
      if (
        !verification.providerTransactionId ||
        typeof verification.providerTransactionId !== 'string' ||
        verification.providerTransactionId.trim() === ''
      ) {
        console.warn(
          `[PAYMENT_PROCESSOR_WARN] Missing or malformed providerTransactionId for attempt ${attempt.id}. Financial finalization aborted to preserve recoverable PENDING state.`
        );
        return {
          status: 'UNRESOLVED',
          attemptId: attempt.id,
          teamId,
          shardIndex,
          reason:
            'Missing or malformed providerTransactionId from provider verification. Preserving recoverable PENDING state without financial mutation.',
        };
      }

      // 1. Authoritative cross-shard claim check via Directory database
      try {
        const claimOutcome = await this.claimService.claimOrVerifyOwnership({
          provider: 'flutterwave',
          providerTransactionId: verification.providerTransactionId,
          paymentAttemptId: attempt.id,
          teamId,
          shardIndex,
        });

        if (claimOutcome.status === 'CONFLICTING_OWNERSHIP') {
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PaymentStatus.HELD_FOR_RECONCILIATION,
              failureCode: 'DUPLICATE_PROVIDER_TRANSACTION_ID',
              providerTransactionId: verification.providerTransactionId,
              providerAmountMinor: verification.verifiedAmountCents,
              providerCurrency: verification.providerCurrency,
            },
          });
          return {
            status: 'HELD_FOR_RECONCILIATION',
            attemptId: attempt.id,
            teamId,
            shardIndex,
            failureCode: 'DUPLICATE_PROVIDER_TRANSACTION_ID',
            reason: `Transaction ID ${verification.providerTransactionId} is already claimed by attempt ${claimOutcome.existingClaim.paymentAttemptId} in shard ${claimOutcome.existingClaim.shardIndex}`,
          };
        }
      } catch (claimErr: any) {
        console.warn(`[PAYMENT_PROCESSOR_WARN] Directory claim registry error for attempt ${attempt.id}:`, claimErr?.message);
        // Preserve PENDING on transient directory error
        return {
          status: 'UNRESOLVED',
          attemptId: attempt.id,
          teamId,
          shardIndex,
          reason: `Directory claim registry transient error: ${claimErr?.message || 'Unknown error'}`,
        };
      }

      // 2. Defense-in-depth: Scan both configured shards for completed attempts
      const queryAttempts = async (client: ShardPrismaClient | null) => {
        if (!client) return [];
        return client.paymentAttempt.findMany({
          where: {
            providerTransactionId: verification.providerTransactionId,
            status: PaymentStatus.SUCCEEDED,
          },
        });
      };

      const [s0Matches, s1Matches] = await Promise.all([
        queryAttempts(this.shard0),
        queryAttempts(this.shard1),
      ]);

      const allMatches = [...s0Matches, ...s1Matches];
      const hasDuplicate = allMatches.some((p: any) => p.id !== attempt.id);

      if (hasDuplicate) {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PaymentStatus.HELD_FOR_RECONCILIATION,
            failureCode: 'DUPLICATE_PROVIDER_TRANSACTION_ID',
          },
        });
        return {
          status: 'HELD_FOR_RECONCILIATION',
          attemptId: attempt.id,
          teamId,
          shardIndex,
          failureCode: 'DUPLICATE_PROVIDER_TRANSACTION_ID',
          reason: `Transaction ID ${verification.providerTransactionId} was already applied on a shard`,
        };
      }

      // Step F: Recalculate and validate store credit enforcing financial balancing
      const currentLedgerCredit = await LedgerService.calculateCreditBalance(tx, teamId);

      const creditResolution = await this.determineCreditAllocation(
        attempt,
        subscription,
        currentLedgerCredit,
        tx
      );

      if (!creditResolution.valid) {
        await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: PaymentStatus.HELD_FOR_RECONCILIATION,
            failureCode: creditResolution.failureCode,
            providerTransactionId: verification.providerTransactionId,
            providerAmountMinor: verification.verifiedAmountCents,
            providerCurrency: verification.providerCurrency,
          },
        });

        return {
          status: 'HELD_FOR_RECONCILIATION',
          attemptId: attempt.id,
          subscriptionId: subscription.id,
          teamId,
          shardIndex,
          failureCode: creditResolution.failureCode,
          reason: `Store credit reconciliation required: ${creditResolution.failureCode}`,
        };
      }

      const creditToConsume = creditResolution.creditToConsume;
      const now = new Date();

      // Step G: Purpose-Specific Financial Application
      switch (attempt.purpose) {
        case PaymentPurpose.INITIAL_CHECKOUT: {
          // If attempt was previously ABANDONED, check safety before reviving
          if (attempt.status === PaymentStatus.ABANDONED && subscription.status === SubscriptionStatus.ACTIVE) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'STALE_ABANDONED_SUBSCRIPTION_ACTIVE',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'STALE_ABANDONED_SUBSCRIPTION_ACTIVE',
              reason: 'Team already has an active subscription; cannot revive abandoned checkout',
            };
          }

          // If team already has ACTIVE subscription, hold for reconciliation
          if (subscription.status === SubscriptionStatus.ACTIVE) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'STALE_CHECKOUT_ALREADY_ACTIVE',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'STALE_CHECKOUT_ALREADY_ACTIVE',
              reason: 'Team already has an active subscription; initial checkout is stale',
            };
          }

          // Must have target plan tier
          if (!attempt.targetPlanTier) {
            throw new Error(`MISSING_TARGET_PLAN: Attempt ${attempt.id}`);
          }

          const targetPlanTier = attempt.targetPlanTier as PlanTier;
          const targetExtraSeats = attempt.targetExtraSeats ?? 0;

          // BUG-INT2: recheck capacity under the Team row lock at settlement. A paid
          // but unusable checkout is held for reconciliation; it is never silently activated.
          const capacity = await evaluateSeatCapacity(
            tx,
            teamId,
            targetPlanTier,
            targetExtraSeats,
            this.ownerCountsAsSeat
          );
          if (!capacity.allowed) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
              reason: `Payment verified but committed seats (${capacity.seatsInUse}) exceed the purchased limit (${capacity.seatLimit})`,
            };
          }

          const periodStart = now;
          const { periodEnd } = computeNextBillingPeriod(periodStart, periodStart.getUTCDate());

          // Update Subscription
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              status: SubscriptionStatus.ACTIVE,
              planTier: targetPlanTier,
              extraSeats: targetExtraSeats,
              billingAnchorDay: periodStart.getUTCDate(),
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd,
              graceEndsAt: null,
              cancelAtPeriodEnd: false,
              pendingPlanTier: null,
              pendingExtraSeats: null,
              pendingEffectiveAt: null,
            },
          });

          // Append Immutable Ledger Entry
          await LedgerService.recordPeriodCharge(tx, {
            teamId,
            subscriptionId: subscription.id,
            cashChargedCents: attempt.amountCents,
            appliedCreditCents: creditToConsume,
            grossCents: attempt.amountCents + creditToConsume,
            planTier: targetPlanTier,
            extraSeats: targetExtraSeats,
            periodStart,
            periodEnd,
            paymentAttemptId: attempt.id,
            sourceEventId: verification.providerTransactionId,
            note: `Initial checkout via Flutterwave (${verification.providerTransactionId})`,
          });

          // Mark payment attempt SUCCEEDED
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              failureCode: null,
              providerTransactionId: verification.providerTransactionId,
              providerAmountMinor: verification.verifiedAmountCents,
              providerCurrency: verification.providerCurrency,
            },
          });

          break;
        }

        case PaymentPurpose.PRORATION_CHARGE: {
          // Associated quote validation
          if (!attempt.quoteId) {
            throw new Error(`MISSING_QUOTE_ID: Proration attempt ${attempt.id}`);
          }

          const quote = await tx.billingQuote.findUnique({
            where: { id: attempt.quoteId },
          });

          if (!quote) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'QUOTE_NOT_FOUND',
                providerTransactionId: verification.providerTransactionId,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'QUOTE_NOT_FOUND',
            };
          }

          if (quote.usedAt) {
            // Safe, idempotent recovery STRICTLY for historical upgrade attempts held
            // because reserveSubscriptionChange previously set quote.usedAt in the exact
            // same DB transaction as PaymentAttempt creation (within 60s of attempt.createdAt).
            // Prevents 2-call self-bypass on newly created invalid attempts or previously used quotes.
            let canReconcileLegacyPrematureQuoteUse = false;
            const usedAtMs = new Date(quote.usedAt).getTime();
            const attemptCreatedMs = attempt.createdAt ? new Date(attempt.createdAt).getTime() : NaN;
            const isSameReservationWindow =
              Number.isFinite(usedAtMs) &&
              Number.isFinite(attemptCreatedMs) &&
              Math.abs(usedAtMs - attemptCreatedMs) <= 60_000;

            if (
              attempt.status === PaymentStatus.HELD_FOR_RECONCILIATION &&
              attempt.failureCode === 'QUOTE_ALREADY_USED' &&
              isSameReservationWindow &&
              typeof tx.paymentAttempt?.findMany === 'function'
            ) {
              const quoteAttempts = await tx.paymentAttempt.findMany({
                where: { teamId, quoteId: quote.id },
              });
              const hasOtherActiveOrSettledAttempt = quoteAttempts.some(
                (other: any) =>
                  other.id !== attempt.id &&
                  other.status !== PaymentStatus.FAILED &&
                  other.status !== PaymentStatus.ABANDONED
              );
              canReconcileLegacyPrematureQuoteUse = !hasOtherActiveOrSettledAttempt;
            }

            if (!canReconcileLegacyPrematureQuoteUse) {
              await tx.paymentAttempt.update({
                where: { id: attempt.id },
                data: {
                  status: PaymentStatus.HELD_FOR_RECONCILIATION,
                  failureCode: 'QUOTE_ALREADY_USED',
                  providerTransactionId: verification.providerTransactionId,
                  providerAmountMinor: verification.verifiedAmountCents,
                  providerCurrency: verification.providerCurrency,
                },
              });
              return {
                status: 'HELD_FOR_RECONCILIATION',
                attemptId: attempt.id,
                teamId,
                shardIndex,
                failureCode: 'QUOTE_ALREADY_USED',
              };
            }
          }

          // Verify subscription is still active and can accept upgrade
          if (subscription.status !== SubscriptionStatus.ACTIVE) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'SUBSCRIPTION_NOT_ACTIVE',
                providerTransactionId: verification.providerTransactionId,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'SUBSCRIPTION_NOT_ACTIVE',
            };
          }

          // Check if subscription changed mid-flight to something conflicting
          if (
            (quote.fromPlanTier && subscription.planTier && quote.fromPlanTier !== subscription.planTier) ||
            (quote.fromExtraSeats !== undefined && subscription.extraSeats !== undefined && quote.fromExtraSeats !== subscription.extraSeats)
          ) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'SUBSCRIPTION_CHANGED_MID_FLIGHT',
                providerTransactionId: verification.providerTransactionId,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'SUBSCRIPTION_CHANGED_MID_FLIGHT',
            };
          }

          // BUG-INT2: seats may have been committed after checkout was created.
          const capacity = await evaluateSeatCapacity(
            tx,
            teamId,
            quote.toPlanTier,
            quote.toExtraSeats,
            this.ownerCountsAsSeat
          );
          if (!capacity.allowed) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
              reason: `Payment verified but committed seats (${capacity.seatsInUse}) exceed the purchased limit (${capacity.seatLimit})`,
            };
          }

          const targetPlanTier = quote.toPlanTier;
          const targetExtraSeats = quote.toExtraSeats;
          const periodStart = subscription.currentPeriodStart ?? now;
          const periodEnd = subscription.currentPeriodEnd ?? now;

          // Apply authorized plan increase
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              planTier: targetPlanTier,
              extraSeats: targetExtraSeats,
            },
          });

          // Mark quote used
          await tx.billingQuote.update({
            where: { id: quote.id },
            data: { usedAt: now },
          });

          // Append Immutable Proration Charge Entry
          await LedgerService.recordProrationCharge(tx, {
            teamId,
            subscriptionId: subscription.id,
            netCents: attempt.amountCents,
            planTier: targetPlanTier,
            extraSeats: targetExtraSeats,
            periodStart,
            periodEnd,
            paymentAttemptId: attempt.id,
            sourceEventId: verification.providerTransactionId,
            note: `Mid-cycle upgrade via Flutterwave (${verification.providerTransactionId})`,
          });

          // Mark payment attempt SUCCEEDED
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              failureCode: null,
              providerTransactionId: verification.providerTransactionId,
              providerAmountMinor: verification.verifiedAmountCents,
              providerCurrency: verification.providerCurrency,
            },
          });

          break;
        }

        case PaymentPurpose.RENEWAL: {
          const planTier = subscription.planTier ?? (attempt.targetPlanTier as PlanTier) ?? PlanTier.STARTER;
          const extraSeats = subscription.extraSeats;

          // Apply scheduled plan change at renewal boundary if pending
          let nextPlanTier = planTier;
          let nextExtraSeats = extraSeats;

          if (subscription.pendingPlanTier) {
            // Revalidate capacity under PRD FR-094a with the same committed-seat
            // definition used by every other billing path.
            const capacity = await evaluateSeatCapacity(
              tx,
              subscription.teamId,
              subscription.pendingPlanTier,
              subscription.pendingExtraSeats ?? 0,
              this.ownerCountsAsSeat
            );
            const { seatsInUse, seatLimit, ownerUserId } = capacity;

            if (!capacity.allowed) {
              // The attempt was authorized against the scheduled target. Retaining the
              // current plan is only financially safe when the verified amount exactly
              // matches the retained plan. Otherwise preserve the provider settlement
              // and hold for manual reconciliation instead of inventing a price change.
              const retainedCatalogTotal = calculateMonthlyTotal(planTier, extraSeats);
              if (attempt.amountCents + creditToConsume !== retainedCatalogTotal) {
                await tx.paymentAttempt.update({
                  where: { id: attempt.id },
                  data: {
                    status: PaymentStatus.HELD_FOR_RECONCILIATION,
                    failureCode: 'SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED',
                    providerTransactionId: verification.providerTransactionId,
                    providerAmountMinor: verification.verifiedAmountCents,
                    providerCurrency: verification.providerCurrency,
                  },
                });
                return {
                  status: 'HELD_FOR_RECONCILIATION',
                  attemptId: attempt.id,
                  subscriptionId: subscription.id,
                  teamId,
                  shardIndex,
                  failureCode: 'SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED',
                  reason:
                    'Scheduled downgrade capacity exceeded and the verified amount does not match the retained plan; payment held for reconciliation',
                };
              }

              // Cancel pending downgrade; retain current plan
              nextPlanTier = planTier;
              nextExtraSeats = extraSeats;

              // Notify Owner through approved notification architecture
              if (ownerUserId) {
                const targetTier = subscription.pendingPlanTier;
                const downgradeIntent = await this.notificationService.createIntentInTx(tx, {
                  teamId: subscription.teamId,
                  recipientUserId: ownerUserId,
                  category: 'BILLING',
                  type: 'BILLING_DOWNGRADE_REJECTED',
                  urgent: false,
                  dedupeKey: `billing:downgrade_rejected:${subscription.teamId}:${subscription.id}:${new Date().toISOString().slice(0, 10)}`,
                  payload: {
                    teamId: subscription.teamId,
                    subscriptionId: subscription.id,
                    attemptedPlanTier: targetTier,
                    retainedPlanTier: planTier,
                    seatsInUse,
                    targetSeatLimit: seatLimit,
                    title: 'Scheduled Downgrade Cancelled',
                    body: `Your scheduled downgrade to ${targetTier} was cancelled because your team has ${seatsInUse} committed seats, exceeding the ${seatLimit}-seat limit. Your ${planTier} plan has been renewed.`,
                  },
                });
                pendingBillingIntents.push(downgradeIntent);
              }
            } else {
              nextPlanTier = subscription.pendingPlanTier;
              if (subscription.pendingExtraSeats !== null && subscription.pendingExtraSeats !== undefined) {
                nextExtraSeats = subscription.pendingExtraSeats;
              }
            }
          }

          const baseDate = subscription.currentPeriodEnd ?? now;
          const { periodStart: nextStart, periodEnd: nextEnd } = computeNextBillingPeriod(
            baseDate,
            subscription.billingAnchorDay
          );

          // Update Subscription
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              status: SubscriptionStatus.ACTIVE,
              planTier: nextPlanTier,
              extraSeats: nextExtraSeats,
              currentPeriodStart: nextStart,
              currentPeriodEnd: nextEnd,
              graceEndsAt: null,
              pendingPlanTier: null,
              pendingExtraSeats: null,
              pendingEffectiveAt: null,
            },
          });

          // Append Immutable Period Charge Entry
          const catalogTotal = calculateMonthlyTotal(nextPlanTier, nextExtraSeats);
          await LedgerService.recordPeriodCharge(tx, {
            teamId,
            subscriptionId: subscription.id,
            cashChargedCents: attempt.amountCents,
            appliedCreditCents: creditToConsume,
            grossCents: catalogTotal,
            planTier: nextPlanTier,
            extraSeats: nextExtraSeats,
            periodStart: nextStart,
            periodEnd: nextEnd,
            paymentAttemptId: attempt.id,
            sourceEventId: verification.providerTransactionId,
            note: `Subscription renewal via Flutterwave (${verification.providerTransactionId})`,
          });

          // Mark payment attempt SUCCEEDED
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              failureCode: null,
              providerTransactionId: verification.providerTransactionId,
              providerAmountMinor: verification.verifiedAmountCents,
              providerCurrency: verification.providerCurrency,
            },
          });

          break;
        }

        case PaymentPurpose.RENEWAL_RETRY: {
          const planTier = subscription.planTier ?? (attempt.targetPlanTier as PlanTier) ?? PlanTier.STARTER;
          const extraSeats = subscription.extraSeats;

          // Guard against stale retry if subscription is already ACTIVE
          if (subscription.status === SubscriptionStatus.ACTIVE) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'STALE_RETRY_ALREADY_ACTIVE',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'STALE_RETRY_ALREADY_ACTIVE',
              reason: 'Subscription is already active; retry payment is stale',
            };
          }

          // BUG-INT2: recheck paid capacity before restoring access at settlement.
          const capacity = await evaluateSeatCapacity(
            tx,
            teamId,
            planTier,
            extraSeats,
            this.ownerCountsAsSeat
          );
          if (!capacity.allowed) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: PaymentStatus.HELD_FOR_RECONCILIATION,
                failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
                providerTransactionId: verification.providerTransactionId,
                providerAmountMinor: verification.verifiedAmountCents,
                providerCurrency: verification.providerCurrency,
              },
            });
            return {
              status: 'HELD_FOR_RECONCILIATION',
              attemptId: attempt.id,
              teamId,
              shardIndex,
              failureCode: 'SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT',
              reason: `Payment verified but committed seats (${capacity.seatsInUse}) exceed the purchased limit (${capacity.seatLimit})`,
            };
          }

          // Compute new billing period from anchor
          const baseDate = subscription.currentPeriodEnd && subscription.currentPeriodEnd > now
            ? subscription.currentPeriodEnd
            : now;
          const { periodStart: nextStart, periodEnd: nextEnd } = computeNextBillingPeriod(
            baseDate,
            subscription.billingAnchorDay
          );

          // Restore subscription to ACTIVE, clear grace restrictions
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              status: SubscriptionStatus.ACTIVE,
              currentPeriodStart: nextStart,
              currentPeriodEnd: nextEnd,
              graceEndsAt: null,
            },
          });

          // Append Immutable Period Charge Entry
          const catalogTotal = calculateMonthlyTotal(planTier, extraSeats);
          await LedgerService.recordPeriodCharge(tx, {
            teamId,
            subscriptionId: subscription.id,
            cashChargedCents: attempt.amountCents,
            appliedCreditCents: creditToConsume,
            grossCents: catalogTotal,
            planTier,
            extraSeats,
            periodStart: nextStart,
            periodEnd: nextEnd,
            paymentAttemptId: attempt.id,
            sourceEventId: verification.providerTransactionId,
            note: `Renewal retry payment via Flutterwave (${verification.providerTransactionId})`,
          });

          // Mark payment attempt SUCCEEDED
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              failureCode: null,
              providerTransactionId: verification.providerTransactionId,
              providerAmountMinor: verification.verifiedAmountCents,
              providerCurrency: verification.providerCurrency,
            },
          });

          break;
        }

        default:
          throw new Error(`UNSUPPORTED_PAYMENT_PURPOSE: ${attempt.purpose}`);
      }

      // Record billing notification intent transactionally (PRD Section 6.3)
      try {
        const team = await tx.team.findUnique({
          where: { id: teamId },
          select: { ownerUserId: true },
        });
        if (team?.ownerUserId) {
          const billingSuccessIntent = await this.notificationService.recordBillingNotification(tx, {
            teamId,
            ownerUserId: team.ownerUserId,
            eventType: 'BILLING_PAYMENT_SUCCESS',
            payload: {
              teamId,
              subscriptionId: subscription.id,
              paymentAttemptId: attempt.id,
              amountCents: attempt.amountCents,
              planTier: (attempt.targetPlanTier ?? subscription.planTier) ?? undefined,
            },
          });
          pendingBillingIntents.push(billingSuccessIntent);
        }
      } catch (err: unknown) {
        console.warn(`[PAYMENT_PROCESSOR] Non-blocking billing notification recording warning: ${err}`);
      }

      return {
        status: 'ACTIVATED',
        attemptId: attempt.id,
        subscriptionId: subscription.id,
        teamId,
        shardIndex,
      };
    });

    if (pendingBillingIntents.length > 0 && txResult.status === 'ACTIVATED') {
      void this.notificationService.dispatchCommittedIntents(pendingBillingIntents);
    }

    return txResult;
  }
}
