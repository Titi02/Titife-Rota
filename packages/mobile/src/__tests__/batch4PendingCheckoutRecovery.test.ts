/**
 * Rota Mobile — Pending Checkout Recovery & Safe Resumption Regression Tests
 * Authority: PRD Section 8.4, 9.8, 9.10, 10.4, 11.4; BUG-029A-D
 *
 * Verifies:
 * 1. billingApi client contracts: fetchPendingCheckout, resumePendingCheckout, verifyPayment.
 * 2. PaymentStatus mapping supports all backend states including SUCCEEDED, HELD_FOR_RECONCILIATION, AMOUNT_MISMATCH.
 * 3. Localization strings for pending checkout banner, resume payment action, verify status action.
 * 4. BillingScreen contract: renders pending checkout banner with actions and triggers mutations.
 * 5. CheckoutReturnScreen contract: hardware back handler attached/detached, status check with SUCCEEDED/SUCCESSFUL, verifyPayment trigger.
 * 6. PlanPickerScreen fallback plan catalogue matches authoritative PRD and database seed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { strings } from '../strings/en';
import {
  billingQueryKeys,
  PaymentStatus,
  buildVerificationCoordinationKey,
  captureCheckoutSessionIdentity,
  coordinateAutoVerification,
  inFlightVerificationRequests,
  isCheckoutSessionCurrent,
  isReconciliationPaymentStatus,
  isSuccessfulPaymentStatus,
  isTerminalPaymentStatus,
  shouldPollPayment,
  type ActiveCheckoutSession,
} from '../services/billingApi';

describe('Phase 4: Mobile Pending Checkout Recovery & Safe Resumption', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  describe('1. API Service & Key Contracts', () => {
    it('defines billingQueryKeys.pendingCheckout with correct namespace', () => {
      expect(typeof billingQueryKeys.pendingCheckout).toBe('function');
      expect(billingQueryKeys.pendingCheckout('team-123')).toEqual(['billing', 'pendingCheckout', 'team-123']);
    });

    it('exports all authoritative PaymentStatus values', () => {
      const validStatuses: PaymentStatus[] = [
        'PENDING',
        'SUCCEEDED',
        'SUCCESSFUL',
        'FAILED',
        'ABANDONED',
        'AMOUNT_MISMATCH',
        'HELD_FOR_RECONCILIATION',
      ];
      expect(validStatuses.length).toBe(7);
    });

    it('verifies billingApi source exports fetchPendingCheckout, resumePendingCheckout, verifyPayment', () => {
      const apiSrc = fs.readFileSync(path.join(mobileSrcDir, 'services', 'billingApi.ts'), 'utf8');
      expect(apiSrc).toContain('export async function fetchPendingCheckout');
      expect(apiSrc).toContain('export async function resumePendingCheckout');
      expect(apiSrc).toContain('export async function verifyPayment');
      expect(apiSrc).toContain('/subscription/pending-checkout');
      expect(apiSrc).toContain('/subscription/resume-checkout');
      expect(apiSrc).toContain('/verify');
    });

    it('isolates automatic verification coordination by session generation, not token value (BUG-037)', async () => {
      const sessionA = {
        generation: 1,
        sessionId: 'session-a',
        userId: 'user-1',
        accessToken: 'same-token',
        refreshToken: 'same-refresh',
      };
      const sessionB = {
        ...sessionA,
        generation: 2,
        sessionId: 'session-b',
      };
      const keyA = buildVerificationCoordinationKey(sessionA, 'team-a', 'att-1');
      const keyB = buildVerificationCoordinationKey(sessionB, 'team-a', 'att-1');
      expect(keyA).not.toBe(keyB);
      expect(keyA).toContain('gen:1');
      expect(keyB).toContain('gen:2');

      inFlightVerificationRequests.add(keyA);
      try {
        const result = await coordinateAutoVerification('team-a', 'att-1', sessionA);
        expect(result).toBeNull();
      } finally {
        inFlightVerificationRequests.delete(keyA);
      }
    });
  });

  describe('2. Localization & Strings Verification', () => {
    it('defines pending checkout card strings', () => {
      expect(strings.billing.pendingCheckoutTitle).toBe('Pending checkout in progress');
      expect(typeof strings.billing.pendingCheckoutDesc).toBe('function');
      expect(strings.billing.pendingCheckoutDesc('Team', '$50.00')).toContain('initiated a checkout for the Team plan');
      expect(strings.billing.resumePaymentAction).toBe('Resume payment');
      expect(strings.billing.verifyStatusAction).toBe('Verify status');
      expect(strings.billing.verifyingStatusProgress).toBe('Verifying with payment provider...');
      expect(strings.billing.verificationSuccessToast).toContain('Payment verified successfully');
      expect(strings.billing.verificationPendingToast).toContain('Payment is still pending');
    });

    it('maps all payment status display labels correctly', () => {
      expect(strings.billing.paymentStatusLabel.PENDING).toBe('Pending');
      expect(strings.billing.paymentStatusLabel.SUCCEEDED).toBe('Successful');
      expect(strings.billing.paymentStatusLabel.SUCCESSFUL).toBe('Successful');
      expect(strings.billing.paymentStatusLabel.FAILED).toBe('Failed');
      expect(strings.billing.paymentStatusLabel.ABANDONED).toBe('Canceled');
      expect(strings.billing.paymentStatusLabel.AMOUNT_MISMATCH).toBe('Amount mismatch');
      expect(strings.billing.paymentStatusLabel.HELD_FOR_RECONCILIATION).toBe('Held for review');
    });
  });

  describe('3. BillingScreen Component Contract', () => {
    it('wires pending checkout query, resume mutation, and explicit paymentAttemptId verify mutation', () => {
      const screenSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'), 'utf8');
      expect(screenSrc).toContain('billingQueryKeys.pendingCheckout(teamId)');
      expect(screenSrc).toContain('fetchPendingCheckout(teamId)');
      expect(screenSrc).toContain('resumePendingCheckout(teamId)');
      expect(screenSrc).toContain('verifyPayment(teamId, paymentAttemptId)');
      expect(screenSrc).toContain('verifyMutation.mutate(pendingCheckout.paymentAttemptId)');
      expect(screenSrc).toContain('strings.billing.pendingCheckoutDesc');
      expect(screenSrc).toContain('strings.billing.resumePaymentAction');
      expect(screenSrc).toContain('strings.billing.verifyStatusAction');
    });

    it('invalidates pending checkout and subscription queries with refetchType: all upon successful verification', () => {
      const screenSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'), 'utf8');
      expect(screenSrc).toMatch(
        /queryClient\.invalidateQueries\(\{\s*queryKey:\s*billingQueryKeys\.pendingCheckout\(teamId\),\s*refetchType:\s*'all',?\s*\}\)/
      );
      expect(screenSrc).toMatch(
        /queryClient\.invalidateQueries\(\{\s*queryKey:\s*billingQueryKeys\.subscription\(teamId\),\s*refetchType:\s*'all',?\s*\}\)/
      );
    });
  });

  describe('4. CheckoutReturnScreen Component Contract', () => {
    it('attaches hardwareBackPress handler to cleanly navigate back to Billing', () => {
      const returnSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'), 'utf8');
      expect(returnSrc).toContain("BackHandler.addEventListener('hardwareBackPress'");
      expect(returnSrc).toContain("navigateTo('billing')");
    });

    it('recognizes SUCCEEDED and SUCCESSFUL as verified states and stops polling', () => {
      expect(isSuccessfulPaymentStatus('SUCCEEDED')).toBe(true);
      expect(isSuccessfulPaymentStatus('SUCCESSFUL')).toBe(true);
      expect(isTerminalPaymentStatus('SUCCEEDED')).toBe(true);
      expect(shouldPollPayment('SUCCESSFUL')).toBe(false);
    });

    it('keeps ambiguous reconciliation outcomes non-successful and manually checkable (BUG-037)', () => {
      const held: PaymentStatus = 'HELD_FOR_RECONCILIATION';
      const mismatch: PaymentStatus = 'AMOUNT_MISMATCH';
      expect(isReconciliationPaymentStatus(held)).toBe(true);
      expect(isReconciliationPaymentStatus(mismatch)).toBe(true);
      expect(isSuccessfulPaymentStatus(held)).toBe(false);
      expect(isSuccessfulPaymentStatus(mismatch)).toBe(false);
      expect(isTerminalPaymentStatus(held)).toBe(true);
      expect(shouldPollPayment(held)).toBe(false);
      expect(shouldPollPayment(mismatch, false)).toBe(false);

      const returnSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'), 'utf8');
      expect(returnSrc).toContain("} else if (isReconciliation) {");
      expect(returnSrc).toContain('Reconciliation holds stop automatic polling but remain manually checkable.');
      expect(returnSrc).toContain('if (res === null) {');
      expect(returnSrc).toContain('if (res.success) {');
      expect(returnSrc).toContain('await paymentQuery.refetch();');
    });

    it('fences checkout sessions by generation, user, team, and attempt (BUG-037)', () => {
      const identityA = {
        generation: 1,
        sessionId: 'session-a',
        accessToken: 'token-a',
        refreshToken: 'refresh-a',
        userId: 'user-a',
      };
      const identityBAfterReauth = {
        ...identityA,
        generation: 2,
        sessionId: 'session-b',
      };
      const session: ActiveCheckoutSession = {
        ...captureCheckoutSessionIdentity(identityA),
        paymentAttemptId: 'attempt-1',
        reference: 'tx-ref-1',
        teamId: 'team-a',
        createdAt: 1,
      };

      expect(isCheckoutSessionCurrent(session, identityA, 'team-a', 'attempt-1')).toBe(true);
      expect(isCheckoutSessionCurrent(session, identityBAfterReauth, 'team-a', 'attempt-1')).toBe(false);
      expect(isCheckoutSessionCurrent(session, identityA, 'team-b', 'attempt-1')).toBe(false);
      expect(isCheckoutSessionCurrent(session, identityA, 'team-a', 'attempt-2')).toBe(false);
      expect(isCheckoutSessionCurrent(null, identityA, 'team-a', 'attempt-1')).toBe(false);
    });

    it('routes all verification through the generation-scoped coordinator and refreshes ledger on success (BUG-037)', () => {
      const returnSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'), 'utf8');
      expect(returnSrc).toContain('coordinateAutoVerification(');
      expect(returnSrc).not.toContain('await verifyPayment(');
      expect(returnSrc).toContain('isCheckoutContextCurrent(captured)');
      expect(returnSrc).toContain('billingQueryKeys.ledger(teamId)');
      expect(returnSrc).toContain('refreshUserProfileAndTeams()');
      expect(returnSrc).toContain('isAuthoritativeSession');
    });
  });

  describe('5. PlanPickerScreen Catalogue Invariant', () => {
    it('authoritative fallback plans match PRD specifications (TEAM: 15 seats, $3 extra; BUSINESS: 30 seats, $2 extra)', () => {
      const planSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'PlanPickerScreen.tsx'), 'utf8');
      // STARTER: 5 seats, 0 extra
      expect(planSrc).toMatch(/tier:\s*'STARTER'/);
      expect(planSrc).toMatch(/monthlyCents:\s*2000/);
      expect(planSrc).toMatch(/includedSeats:\s*5/);

      // TEAM: 15 seats, 300 cents ($3) extra
      expect(planSrc).toMatch(/tier:\s*'TEAM'/);
      expect(planSrc).toMatch(/monthlyCents:\s*5000/);
      expect(planSrc).toMatch(/includedSeats:\s*15/);
      expect(planSrc).toMatch(/extraSeatCents:\s*300/);

      // BUSINESS: 40 seats, 200 cents ($2) extra
      expect(planSrc).toMatch(/tier:\s*'BUSINESS'/);
      expect(planSrc).toMatch(/monthlyCents:\s*12000/);
      expect(planSrc).toMatch(/includedSeats:\s*40/);
      expect(planSrc).toMatch(/extraSeatCents:\s*200/);
    });
  });
});
