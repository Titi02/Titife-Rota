/**
 * Rota Mobile — Batch 3 Subscription State Presentation Regression Tests
 * Authority: PRD Section 9, Section 10.1, BUG-015
 *
 * Verifies:
 * 1. accessStateToBannerStatus maps NO_SUBSCRIPTION to 'no_subscription', not 'grace' or 'restricted'.
 * 2. Unsubscribed teams are write-restricted without describing them as past-due or failed renewal.
 * 3. RestrictedBanner renders accurate 'No active subscription — Choose a plan' message for NO_SUBSCRIPTION.
 * 4. SeatUsageIndicator suppresses 'Over limit' and 'Full' warnings when seatLimit is 0 or team is unsubscribed.
 * 5. Existing subscription states (ACTIVE, GRACE, RESTRICTED) remain completely intact and unchanged.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { accessStateToBannerStatus, isTeamWriteRestricted, normalizeTeamAccessState } from '../utils/roles';
import { resolveSeatUsagePresentation } from '../utils/seatUsage';
import { strings } from '../strings/en';

describe('Batch 3 (BUG-015): Subscription State Presentation & NO_SUBSCRIPTION Hygiene', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  describe('accessStateToBannerStatus & normalizeTeamAccessState', () => {
    it('maps NO_SUBSCRIPTION to "no_subscription" (not grace or restricted)', () => {
      expect(accessStateToBannerStatus('NO_SUBSCRIPTION')).toBe('no_subscription');
      expect(accessStateToBannerStatus('no_subscription')).toBe('no_subscription');
      expect(normalizeTeamAccessState('NO_SUBSCRIPTION')).toBe('NO_SUBSCRIPTION');
      expect(normalizeTeamAccessState('no_subscription')).toBe('NO_SUBSCRIPTION');
    });

    it('preserves existing ACTIVE, GRACE, PAST_DUE, RESTRICTED, and CANCELED mappings', () => {
      expect(accessStateToBannerStatus('ACTIVE')).toBe('active');
      expect(accessStateToBannerStatus('active')).toBe('active');

      expect(accessStateToBannerStatus('GRACE')).toBe('grace');
      expect(accessStateToBannerStatus('grace')).toBe('grace');
      expect(accessStateToBannerStatus('PAST_DUE')).toBe('grace');
      expect(accessStateToBannerStatus('past_due')).toBe('grace');

      expect(accessStateToBannerStatus('RESTRICTED')).toBe('restricted');
      expect(accessStateToBannerStatus('restricted')).toBe('restricted');
      expect(accessStateToBannerStatus('CANCELED')).toBe('restricted');
      expect(accessStateToBannerStatus('canceled')).toBe('restricted');
    });

    it('enforces that NO_SUBSCRIPTION is write-restricted while preserving entitlement gating', () => {
      expect(isTeamWriteRestricted('NO_SUBSCRIPTION')).toBe(true);
      expect(isTeamWriteRestricted('RESTRICTED')).toBe(true);
      expect(isTeamWriteRestricted('ACTIVE')).toBe(false);
      expect(isTeamWriteRestricted('GRACE')).toBe(false);
    });
  });

  describe('Localization & Component Contract Verification', () => {
    it('defines accurate "No active subscription — Choose a plan" strings for NO_SUBSCRIPTION banner', () => {
      expect(strings.banners.noSubscriptionTitle).toBe('No active subscription');
      expect(strings.banners.noSubscriptionMessage).toBe(
        'Activate a paid plan to unlock team scheduling and roster invites.'
      );
      expect(strings.banners.noSubscriptionAction).toBe('Choose a plan');
    });

    it('does not describe unsubscribed teams as being in a grace period or having a failed renewal', () => {
      // Invariant: no_subscription strings must NOT contain grace or renewal failure phrasing
      expect(strings.banners.noSubscriptionTitle).not.toContain('Grace');
      expect(strings.banners.noSubscriptionTitle).not.toContain('Renewal');
      expect(strings.banners.noSubscriptionMessage).not.toContain('Renewal payment failed');
      expect(strings.banners.noSubscriptionMessage).not.toContain('grace period');
      expect(strings.banners.noSubscriptionAction).not.toContain('Retry');
    });

    it('preserves grace and restricted banner titles and messages for existing states', () => {
      expect(strings.ui.graceDayTitle(1)).toBe('Grace period active, day 1 of 3');
      expect(strings.banners.graceMessage).toBe(
        'Renewal payment failed. Update billing details to prevent team restriction.'
      );
      expect(strings.banners.graceAction).toBe('Update Billing');

      expect(strings.banners.restrictedTitle).toBe('Team Workspace Restricted');
      expect(strings.banners.restrictedMessage).toContain('Shift editing and new scheduling are locked');
      expect(strings.banners.restrictedAction).toBe('Go to Billing');
    });

    it('formats seatsNoPlan cleanly without negative or "0 committed" phrasing', () => {
      expect(strings.ui.seatsNoPlan(1)).toBe('1 active member (no plan)');
      expect(strings.ui.seatsNoPlan(3)).toBe('3 active members (no plan)');
    });

    it('provides specialized un-subscribed message for team invites and schedule screen', () => {
      expect(strings.team.inviteMemberBlockedNoSub).toBe(
        'An active paid plan is required before inviting new members.'
      );
      expect(strings.schedule.restrictedHint).toBe(
        'Activate a paid plan in Settings to publish new shifts.'
      );
    });
  });

  describe('Source Code Contract Audits: Zero false-grace regressions across screens', () => {
    it('verifies RestrictedBanner component supports no_subscription type with CreditCard icon', () => {
      const bannerSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'components', 'ui', 'RestrictedBanner.tsx'),
        'utf8'
      );
      expect(bannerSrc).toContain("'no_subscription'");
      expect(bannerSrc).toContain('CreditCard');
      expect(bannerSrc).toContain('strings.banners.noSubscriptionTitle');
      expect(bannerSrc).toContain('strings.banners.noSubscriptionMessage');
      expect(bannerSrc).toContain('strings.banners.noSubscriptionAction');
    });

    it('verifies SeatUsageIndicator guards isOverCapacity and isFull with seatLimit > 0', () => {
      const seatSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'components', 'ui', 'SeatUsageIndicator.tsx'),
        'utf8'
      );
      expect(seatSrc).toContain('isUnsubscribed');
      expect(seatSrc).toContain('seatLimit > 0');
      expect(seatSrc).toContain('strings.ui.seatsNoPlan');
      // Invariant: cannot evaluate full/over when unsubscribed or limit is 0
      expect(seatSrc).toMatch(/isFull = !isUnsubscribed && seatLimit > 0 && seatsUsed >= seatLimit/);
      expect(seatSrc).toMatch(/isOverCapacity = !isUnsubscribed && seatLimit > 0 && seatsUsed > seatLimit/);
    });

    it('verifies AppNavigator uses toRestrictedBannerType on top shell banner instead of fragile ternary', () => {
      const navSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
        'utf8'
      );
      expect(navSrc).toContain('toRestrictedBannerType(teamStatus)');
      expect(navSrc).not.toContain("teamStatus === 'restricted' ? 'restricted' : 'grace'");
    });

    it('verifies TeamRosterScreen uses toRestrictedBannerType and inviteMemberBlockedNoSub', () => {
      const rosterSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'TeamRosterScreen.tsx'),
        'utf8'
      );
      expect(rosterSrc).toContain('toRestrictedBannerType(effectiveAccessState)');
      expect(rosterSrc).toContain('inviteMemberBlockedNoSub');
      expect(rosterSrc).not.toContain("effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'");
    });

    it('verifies MemberDetailScreen uses toRestrictedBannerType', () => {
      const memberSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'MemberDetailScreen.tsx'),
        'utf8'
      );
      expect(memberSrc).toContain('toRestrictedBannerType(effectiveAccessState)');
      expect(memberSrc).not.toContain("effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'");
    });

    it('verifies BillingScreen supports scheduled downgrade cancellation with ConfirmModal (BUG-046)', () => {
      const billingSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'),
        'utf8'
      );
      expect(billingSrc).toContain('cancelScheduledDowngrade');
      expect(billingSrc).toContain('showCancelDowngradeModal');
      expect(billingSrc).toContain('setShowCancelDowngradeModal');
      expect(billingSrc).toContain('cancelDowngradeMutation');
      expect(billingSrc).toContain('strings.billing.cancelDowngradeButtonLabel');
      expect(billingSrc).toContain('strings.billing.cancelDowngradeConfirmTitle');
      expect(billingSrc).toContain('strings.billing.cancelDowngradeConfirmMessage');
      expect(billingSrc).toContain('strings.billing.cancelDowngradeSuccessToast');
    });

    it('verifies strings define scheduled downgrade cancellation labels and messages', () => {
      expect(strings.billing.cancelDowngradeConfirmTitle).toBe('Cancel Scheduled Downgrade');
      expect(strings.billing.cancelDowngradeConfirmMessage).toContain('Are you sure you want to cancel the scheduled downgrade?');
      expect(strings.billing.cancelDowngradeButtonLabel).toBe('Cancel Downgrade');
      expect(strings.billing.cancelDowngradeSuccessToast).toContain('Scheduled downgrade cancelled');
    });

    it('verifies billingApi exports cancelScheduledDowngrade targeting /subscription/cancel-downgrade', () => {
      const apiSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'services', 'billingApi.ts'),
        'utf8'
      );
      expect(apiSrc).toContain('export async function cancelScheduledDowngrade');
      expect(apiSrc).toContain('/subscription/cancel-downgrade');
    });

    it('verifies all restricted-write screens use the authoritative fail-closed gate (BUG-036)', () => {
      const screens = [
        'ScheduleScreen.tsx',
        'CreateEditShiftScreen.tsx',
        'ShiftDetailScreen.tsx',
        'RequestSwapScreen.tsx',
        'SwapsScreen.tsx',
        'SwapDetailScreen.tsx',
        'TeamRosterScreen.tsx',
        'InviteStaffScreen.tsx',
        'MemberDetailScreen.tsx',
      ];
      for (const screen of screens) {
        const src = fs.readFileSync(path.join(mobileSrcDir, 'screens', screen), 'utf8');
        expect(src, screen).toContain("from '../hooks/useTeamWriteAccess'");
        expect(src, screen).toContain('useTeamWriteAccess()');
      }
    });

    it('invalidates teamDetails on successful payment verification and team/session changes', () => {
      const billingSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'),
        'utf8'
      );
      const checkoutSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'),
        'utf8'
      );
      const authSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'context', 'AuthContext.tsx'),
        'utf8'
      );

      expect(billingSrc).toContain('teamQueryKeys.teamDetails(teamId)');
      expect(checkoutSrc).toContain('teamQueryKeys.teamDetails(teamId)');
      expect(authSrc).toContain('queryKeys.teamDetails(nextActiveTeam.teamId)');
      expect(authSrc).toContain('queryKeys.teamDetails(matchedTeam.teamId)');
    });

    it('gates invite revocation behind the same restricted-write state', () => {
      const rosterSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'TeamRosterScreen.tsx'),
        'utf8'
      );
      expect(rosterSrc).toContain('isOffline || isWorkspaceRestricted || isRevokingThis');
      expect(rosterSrc).toContain('if (isWorkspaceRestricted) return;');
    });
  });

  describe('BUG-041: Billing Seat Usage Authoritative Presentation', () => {
    it('passes authoritative planTier, seatLimit (no hardcoded fallback), activeSeats, pendingInvites, and availableSeats from BillingScreen', () => {
      const billingSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'),
        'utf8'
      );
      expect(billingSrc).not.toContain('sub?.seatLimit ?? 5');
      expect(billingSrc).toContain('planTier={sub?.planTier ?? null}');
      expect(billingSrc).toContain('seatLimit={sub?.seatLimit ?? 0}');
      expect(billingSrc).toContain('activeSeats={sub?.activeSeats}');
      expect(billingSrc).toContain('pendingInvites={sub?.pendingInvites}');
      expect(billingSrc).toContain('availableSeats={sub?.availableSeats}');
    });

    it('displays "1 of 5 seats in use" for an active Starter subscription with 1 active member', () => {
      const state = resolveSeatUsagePresentation({
        planTier: 'STARTER',
        seatsUsed: 1,
        seatLimit: 5,
        activeSeats: 1,
        pendingInvites: 0,
        availableSeats: 4,
        summary: 'inUse',
      });

      expect(state.isUnsubscribed).toBe(false);
      expect(state.summaryText).toBe('1 of 5 seats in use');
      expect(state.active).toBe(1);
      expect(state.pending).toBe(0);
      expect(state.available).toBe(4);
      expect(state.isFull).toBe(false);
      expect(state.isOverCapacity).toBe(false);
      expect(state.a11yLabel).toBe('1 active, 0 pending, 4 available');
    });

    it('correctly distinguishes active members, pending invitations, and available seats across Starter, Team, and Business plans', () => {
      const starter = resolveSeatUsagePresentation({
        planTier: 'STARTER',
        seatsUsed: 4,
        seatLimit: 5,
        activeSeats: 2,
        pendingInvites: 2,
        availableSeats: 1,
        summary: 'inUse',
      });
      expect(starter.summaryText).toBe('4 of 5 seats in use');
      expect(starter.active).toBe(2);
      expect(starter.pending).toBe(2);
      expect(starter.available).toBe(1);

      const team = resolveSeatUsagePresentation({
        planTier: 'TEAM',
        seatsUsed: 12,
        seatLimit: 18,
        activeSeats: 10,
        pendingInvites: 2,
        availableSeats: 6,
        summary: 'inUse',
      });
      expect(team.summaryText).toBe('12 of 18 seats in use');
      expect(team.active).toBe(10);
      expect(team.pending).toBe(2);
      expect(team.available).toBe(6);

      const business = resolveSeatUsagePresentation({
        planTier: 'BUSINESS',
        seatsUsed: 33,
        seatLimit: 45,
        activeSeats: 30,
        pendingInvites: 3,
        availableSeats: 12,
        summary: 'inUse',
      });
      expect(business.summaryText).toBe('33 of 45 seats in use');
      expect(business.active).toBe(30);
      expect(business.pending).toBe(3);
      expect(business.available).toBe(12);
    });

    it('preserves clean unsubscribed presentation without duplicating leading count or showing Full/Over limit', () => {
      const unsub = resolveSeatUsagePresentation({
        planTier: null,
        seatsUsed: 1,
        seatLimit: 0,
        activeSeats: 1,
        pendingInvites: 0,
        availableSeats: 0,
        summary: 'inUse',
      });
      expect(unsub.isUnsubscribed).toBe(true);
      expect(unsub.summaryText).toBe('1 active member (no plan)');
      expect(unsub.isFull).toBe(false);
      expect(unsub.isOverCapacity).toBe(false);
      expect(unsub.available).toBe(0);
    });

    it('does not misclassify a positive seatLimit as unsubscribed if planTier is omitted', () => {
      const omittedTier = resolveSeatUsagePresentation({
        seatsUsed: 1,
        seatLimit: 5,
        summary: 'inUse',
      });
      expect(omittedTier.isUnsubscribed).toBe(false);
      expect(omittedTier.summaryText).toBe('1 of 5 seats in use');
    });
  });
});
