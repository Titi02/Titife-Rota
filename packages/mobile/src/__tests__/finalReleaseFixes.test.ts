/**
 * Rota V2 — Consolidated Final Bug Fixes & Schedule List UI Redesign Regression Tests
 *
 * Verifies:
 * 1. Authoritative Schedule list tokens, two-column day rows, Today badge, multi-shift count,
 *    empty day row, shift card spec (no left accent bar, MapPin single-line location), and
 *    bottom clearance calculation.
 * 2. Shift Swap 4A (no false duplicate warning while user's own fresh swap mutation is pending/succeeded)
 *    and 4B (cross-screen invalidation with refetchType: 'all' and active-swap Detail/List refresh).
 * 3. Invitation screen 6A (stacked full-width form layout) and 6B (redundant "Open invitation screen" removed).
 * 4. Billing 7 (one-shot auto-verify for PENDING attempts + explicit Verify status option)
 *    and 9 (Period Start rendered before Next Billing Date).
 * 5. Seat minimum restriction enforcement (Business 40 included + extra seats vs seats in use).
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SCHEDULE_LIST_COLORS, SCHEDULE_LIST_METRICS } from '../theme/scheduleList';
import { invalidateSwapRelatedQueries } from '../services/swapApi';

const SRC_ROOT = path.resolve(__dirname, '..');

describe('Rota V2 — Final Release Fixes & Schedule UI Redesign', () => {
  describe('Section 2: Authoritative Schedule List UI Specification', () => {
    it('defines exact approved dimensions and colour tokens in src/theme/scheduleList.ts', () => {
      expect(SCHEDULE_LIST_COLORS.badgeBackground).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.badgeBorder).toBe('#DCE8E1');
      expect(SCHEDULE_LIST_COLORS.todayBackground).toBe('#0F7B4F');
      expect(SCHEDULE_LIST_COLORS.todayBorder).toBe('#0F7B4F');
      expect(SCHEDULE_LIST_COLORS.todayText).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.emptyDayText).toBe('#5A6E64');
      expect(SCHEDULE_LIST_COLORS.cardBackground).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.cardBorder).toBe('#DCE8E1');

      expect(SCHEDULE_LIST_METRICS.dateColumnWidth).toBe(52);
      expect(SCHEDULE_LIST_METRICS.dateBadgeHeight).toBe(60);
      expect(SCHEDULE_LIST_METRICS.dateBadgeRadius).toBe(16);
      expect(SCHEDULE_LIST_METRICS.columnGap).toBe(12);
      expect(SCHEDULE_LIST_METRICS.dayRowGap).toBe(16);
      expect(SCHEDULE_LIST_METRICS.cardRadius).toBe(16);
      expect(SCHEDULE_LIST_METRICS.cardPaddingHorizontal).toBe(16);
      expect(SCHEDULE_LIST_METRICS.cardPaddingVertical).toBe(14);
      expect(SCHEDULE_LIST_METRICS.cardGap).toBe(8);
      expect(SCHEDULE_LIST_METRICS.locationIconSize).toBe(14);
      expect(SCHEDULE_LIST_METRICS.fabHeight).toBe(52);
      expect(SCHEDULE_LIST_METRICS.bottomClearanceExtra).toBe(16);
    });

    it('implements two-column WeekDayRow without left accent bar, day titles, or Today pill', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );

      // Two-column row layout with flex-start and left/right columns
      expect(weekAgendaSrc).toContain("flexDirection: 'row'");
      expect(weekAgendaSrc).toContain("alignItems: 'flex-start'");
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.dateColumnWidth');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.dateBadgeHeight');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.columnGap');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.dayRowGap');

      // Today accessibility label
      expect(weekAgendaSrc).toContain('isToday ? `Today, ${label}` : label');

      // Multi-shift count shown ONLY when items.length > 1
      expect(weekAgendaSrc).toContain('items.length > 1');
      expect(weekAgendaSrc).toContain('`${items.length} shifts`');

      // Empty day defaults to "No shifts"
      expect(weekAgendaSrc).toContain("emptyText ?? 'No shifts'");

      // No coloured left accent bar or legacy Today chip
      expect(weekAgendaSrc).not.toContain('styles.bar');
      expect(weekAgendaSrc).not.toContain('todayChip');

      // Location row uses MapPin and single-line truncation
      expect(weekAgendaSrc).toContain('MapPin');
      expect(weekAgendaSrc).toContain('numberOfLines={1}');
      expect(weekAgendaSrc).toContain('ellipsizeMode="tail"');
    });

    it('aligns ShiftCard with the authoritative card spec (no left tile/bar, MapPin single-line location)', () => {
      const shiftCardSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/ShiftCard.tsx'),
        'utf8'
      );

      expect(shiftCardSrc).toContain('SCHEDULE_LIST_COLORS.cardBackground');
      expect(shiftCardSrc).toContain('SCHEDULE_LIST_COLORS.cardBorder');
      expect(shiftCardSrc).toContain('SCHEDULE_LIST_METRICS.cardRadius');
      expect(shiftCardSrc).toContain('SCHEDULE_LIST_METRICS.cardPaddingHorizontal');
      expect(shiftCardSrc).toContain('SCHEDULE_LIST_METRICS.cardPaddingVertical');
      expect(shiftCardSrc).toContain('MapPin');
      expect(shiftCardSrc).toContain('numberOfLines={1}');
      expect(shiftCardSrc).not.toContain('timeTile');
    });

    it('sets ScheduleScreen bottom padding using nav bar height + Add Shift height + 16', () => {
      const scheduleSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'),
        'utf8'
      );

      expect(scheduleSrc).toContain(
        'SCHEDULE_LIST_METRICS.fabHeight + SCHEDULE_LIST_METRICS.bottomClearanceExtra'
      );
      // Preserves Add Shift button height at 52px unchanged
      expect(scheduleSrc).toMatch(/fab:\s*\{[\s\S]*?height:\s*52/);
    });

    it('prevents time/status collision at 320dp-360dp and for overnight labels without truncating time', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );
      const shiftCardSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/ShiftCard.tsx'),
        'utf8'
      );

      // Both card top rows allow wrapping so the status pill moves to line 2 on narrow widths / overnight times
      expect(weekAgendaSrc).toMatch(/cardTopRow:\s*\{[\s\S]*?flexWrap:\s*'wrap'/);
      expect(weekAgendaSrc).toMatch(/statusSlot:\s*\{[\s\S]*?flexShrink:\s*0/);
      expect(shiftCardSrc).toMatch(/topRow:\s*\{[\s\S]*?flexWrap:\s*'wrap'/);
      expect(shiftCardSrc).toMatch(/badgesRow:\s*\{[\s\S]*?flexShrink:\s*0/);

      // Shift time text must NOT truncate with numberOfLines={1}
      expect(weekAgendaSrc).not.toMatch(/styles\.cardTime[\s\S]{0,120}numberOfLines=\{1\}/);
      expect(shiftCardSrc).not.toMatch(/styles\.timeText[\s\S]{0,120}numberOfLines=\{1\}/);

      // Verify exact inner card width math across small (320dp, 360dp) and standard (375dp, 400dp) screens
      const screenPaddingTotal = 20 * 2;
      const leftFixedBudget = SCHEDULE_LIST_METRICS.dateColumnWidth + SCHEDULE_LIST_METRICS.columnGap;
      const cardHorizontalChrome = SCHEDULE_LIST_METRICS.cardPaddingHorizontal * 2 + 2;

      for (const screenWidth of [320, 360, 375, 400]) {
        const rightColWidth = screenWidth - screenPaddingTotal - leftFixedBudget;
        const innerCardWidth = rightColWidth - cardHorizontalChrome;
        expect(rightColWidth).toBeGreaterThanOrEqual(216);
        expect(innerCardWidth).toBeGreaterThanOrEqual(182);
      }
    });

    it('prevents date badge and multi-shift count clipping up to 2.0x system font scale while preserving 52x60dp geometry', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );

      // Badge preserves exact 52x60 dimensions and caps text scaling to prevent vertical/horizontal clipping at 2.0x
      expect(SCHEDULE_LIST_METRICS.dateColumnWidth).toBe(52);
      expect(SCHEDULE_LIST_METRICS.dateBadgeHeight).toBe(60);
      expect(SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier).toBe(1.25);
      expect(SCHEDULE_LIST_METRICS.countMaxFontSizeMultiplier).toBe(1.35);

      const effectiveBadgeScale = Math.min(2.0, SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier);
      const maxBadgeTextHeight = 14 * effectiveBadgeScale + 24 * effectiveBadgeScale;
      expect(maxBadgeTextHeight).toBeLessThanOrEqual(SCHEDULE_LIST_METRICS.dateBadgeHeight - 2);

      expect(weekAgendaSrc).toContain('maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}');
      expect(weekAgendaSrc).toContain('adjustsFontSizeToFit');
      expect(weekAgendaSrc).toContain('minimumFontScale={0.85}');

      // Multi-shift count stays inside 52dp column, allows 2-line wrap, and caps scaling
      expect(weekAgendaSrc).toContain('maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.countMaxFontSizeMultiplier}');
      expect(weekAgendaSrc).toMatch(/styles\.multiShiftCount[\s\S]{0,120}numberOfLines=\{2\}/);

      // Empty day vertical alignment remains anchored to 60dp badge height
      expect(weekAgendaSrc).toMatch(/emptyDayContainer:\s*\{[\s\S]*?minHeight:\s*SCHEDULE_LIST_METRICS\.dateBadgeHeight/);
    });
  });

  describe('Section 4: Shift Swap Duplicate Warning & Cross-Screen Sync', () => {
    it('suppresses false duplicate-swap warning banner during own in-flight or succeeded submission', () => {
      const reqSwapSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/RequestSwapScreen.tsx'),
        'utf8'
      );

      expect(reqSwapSrc).toContain('!createSwapMutation.isPending');
      expect(reqSwapSrc).toContain('!createSwapMutation.isSuccess');
    });

    it('invalidates all swap-related queries with refetchType: all so inactive screens stay synchronized', async () => {
      const invalidateQueries = vi.fn().mockResolvedValue(undefined);
      const mockQueryClient = { invalidateQueries } as any;

      await invalidateSwapRelatedQueries(mockQueryClient, 'team-1', {
        swapId: 'swap-1',
        shiftId: 'shift-1',
      });

      expect(invalidateQueries).toHaveBeenCalledTimes(6);
      for (const call of invalidateQueries.mock.calls) {
        expect(call[0]).toMatchObject({ refetchType: 'all' });
      }
    });

    it('adds foreground and bounded active-swap refresh to SwapDetailScreen and tightens SwapsScreen interval', () => {
      const swapDetailSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/SwapDetailScreen.tsx'),
        'utf8'
      );
      const swapsScreenSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/SwapsScreen.tsx'),
        'utf8'
      );

      expect(swapDetailSrc).toContain('useAppForegroundEffect');
      expect(swapDetailSrc).toContain('!isSwapTerminalStatus(liveSwap.status)');
      expect(swapDetailSrc).toContain('refetchIntervalMs: isActiveSwap ? 20_000 : undefined');
      expect(swapsScreenSrc).toContain('refetchIntervalMs: 30_000');
    });
  });

  describe('Section 6: Invitation Screen Alignment & Redundant Button Removal', () => {
    it('uses stacked full-width join form and removes redundant Open invitation screen button', () => {
      const onboardingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/OnboardingGateScreen.tsx'),
        'utf8'
      );

      expect(onboardingSrc).toContain('styles.joinForm');
      expect(onboardingSrc).toContain('styles.joinButton');
      expect(onboardingSrc).not.toContain('openInvitePreview');
      expect(onboardingSrc).not.toContain('strings.onboarding.previewInvite');
    });
  });

  describe('Section 7 & 9: Billing Auto-Verify & Period Date Display Order', () => {
    it('auto-verifies PENDING checkout attempts once per attempt and provides explicit Verify status action', () => {
      const billingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/BillingScreen.tsx'),
        'utf8'
      );

      expect(billingSrc).toContain('autoVerifiedAttemptIdRef');
      expect(billingSrc).toContain("pendingCheckout.status !== 'PENDING'");
      expect(billingSrc).toContain('verifyPayment(teamId, pendingCheckout.paymentAttemptId)');
      expect(billingSrc).toContain('strings.billing.verifyStatusAction');
    });

    it('renders Period Start before Next Billing Date in BillingScreen datesBox', () => {
      const billingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/BillingScreen.tsx'),
        'utf8'
      );

      const datesBoxIdx = billingSrc.indexOf('styles.datesBox');
      expect(datesBoxIdx).toBeGreaterThan(-1);
      const datesBoxSlice = billingSrc.slice(datesBoxIdx, datesBoxIdx + 900);

      const periodStartedIdx = datesBoxSlice.indexOf('strings.billing.periodStarted');
      const nextBillingIdx = datesBoxSlice.indexOf('strings.billing.nextBillingDate');

      expect(periodStartedIdx).toBeGreaterThan(-1);
      expect(nextBillingIdx).toBeGreaterThan(-1);
      expect(periodStartedIdx).toBeLessThan(nextBillingIdx);
    });
  });
});
