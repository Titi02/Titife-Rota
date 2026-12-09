/**
 * Durable Global Transaction Claim Service (Cross-Shard Uniqueness Registry)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 9.10, AR-05, AR-51, AR-69
 * - .agents/rules/financial-integrity.md
 * - Payment Batch 1 Revision 4 & Final Mandatory Amendments
 *
 * Invariants:
 * 1. Durable Cross-Shard Uniqueness: Authoritative registry resides in Directory database
 *    (ProviderTransactionClaim table), NOT transient Redis keys.
 * 2. Identity Verification: Enforces providerTransactionId, paymentAttemptId, teamId, and shardIndex.
 * 3. Safe Same-Attempt Retries: Returns SAME_ATTEMPT_RETRY when full identity matches.
 * 4. Conflict Rejection: Returns CONFLICTING_OWNERSHIP if claimed by another attempt, team, or shard.
 * 5. Append-Only Durability: Financial claims are NEVER deleted, released, or reassigned.
 */

import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';

export interface ClaimOwnershipInput {
  provider?: string;
  providerTransactionId: string;
  paymentAttemptId: string;
  teamId: string;
  shardIndex: number;
}

export type ClaimOwnershipOutcome =
  | { status: 'NEWLY_CLAIMED'; claim: any }
  | { status: 'SAME_ATTEMPT_RETRY'; claim: any }
  | { status: 'CONFLICTING_OWNERSHIP'; existingClaim: any };

export interface ProviderTransactionClaimServiceDependencies {
  directoryClient?: DirectoryPrismaClient | null;
}

export class ProviderTransactionClaimService {
  private readonly directoryClient: DirectoryPrismaClient | null;

  constructor(depsOrClient?: ProviderTransactionClaimServiceDependencies | DirectoryPrismaClient | null) {
    if (depsOrClient && typeof depsOrClient === 'object' && ('providerTransactionClaim' in depsOrClient || '$transaction' in depsOrClient || '$connect' in depsOrClient)) {
      this.directoryClient = depsOrClient as DirectoryPrismaClient;
    } else {
      const explicitClient = (depsOrClient as ProviderTransactionClaimServiceDependencies | undefined)?.directoryClient;
      this.directoryClient = explicitClient !== undefined ? explicitClient : getDirectoryClient();
    }
  }

  private getDirClient(): DirectoryPrismaClient {
    const client = this.directoryClient !== undefined ? this.directoryClient : getDirectoryClient();
    if (!client) {
      throw new Error('[CLAIM_SERVICE_ERROR] Directory PrismaClient is not available.');
    }
    return client;
  }

  /**
   * Atomically claims or verifies existing ownership of a provider transaction ID.
   * Cross-shard mutual exclusion is guaranteed by PostgreSQL PRIMARY KEY constraint.
   */
  async claimOrVerifyOwnership(input: ClaimOwnershipInput): Promise<ClaimOwnershipOutcome> {
    const client = this.getDirClient();
    let providerTransactionId = String(input.providerTransactionId).trim();
    if (input.provider && input.provider.trim()) {
      const p = input.provider.toLowerCase().trim();
      if (!providerTransactionId.startsWith(`${p}:`)) {
        providerTransactionId = `${p}:${providerTransactionId}`;
      }
    }

    // Historical claim migration safety: check if un-namespaced raw ID already exists to prevent duplicate claims
    const unnamespacedId = providerTransactionId.includes(':')
      ? providerTransactionId.split(':').slice(1).join(':')
      : null;

    if (unnamespacedId) {
      const historicalClaim = await client.providerTransactionClaim.findUnique({
        where: { providerTransactionId: unnamespacedId },
      });
      if (historicalClaim) {
        const isExactMatch =
          historicalClaim.paymentAttemptId === input.paymentAttemptId &&
          historicalClaim.teamId === input.teamId &&
          historicalClaim.shardIndex === input.shardIndex;

        if (isExactMatch) {
          return { status: 'SAME_ATTEMPT_RETRY', claim: historicalClaim };
        }
        return { status: 'CONFLICTING_OWNERSHIP', existingClaim: historicalClaim };
      }
    }

    try {
      const claim = await client.providerTransactionClaim.create({
        data: {
          providerTransactionId,
          paymentAttemptId: input.paymentAttemptId,
          teamId: input.teamId,
          shardIndex: input.shardIndex,
        },
      });

      return { status: 'NEWLY_CLAIMED', claim };
    } catch (err: any) {
      // Prisma P2002: Unique constraint failed on the constraint: (`providerTransactionId`)
      if (err?.code === 'P2002' || err?.message?.toLowerCase().includes('unique constraint') || err?.message?.toLowerCase().includes('primary key')) {
        const existingClaim = await client.providerTransactionClaim.findUnique({
          where: { providerTransactionId },
        });

        if (!existingClaim) {
          throw err;
        }

        const isExactMatch =
          existingClaim.paymentAttemptId === input.paymentAttemptId &&
          existingClaim.teamId === input.teamId &&
          existingClaim.shardIndex === input.shardIndex;

        if (isExactMatch) {
          return { status: 'SAME_ATTEMPT_RETRY', claim: existingClaim };
        }

        return { status: 'CONFLICTING_OWNERSHIP', existingClaim };
      }

      throw err;
    }
  }

  /**
   * Read-only inspection of claim status by provider transaction ID.
   */
  async findClaim(providerTransactionId: string | number): Promise<any | null> {
    const client = this.getDirClient();
    return client.providerTransactionClaim.findUnique({
      where: { providerTransactionId: String(providerTransactionId) },
    });
  }
}
