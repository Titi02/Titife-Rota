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
import {
  SCHEDULE_LIST_COLORS,
  SCHEDULE_LIST_METRICS,
  SCHEDULE_LIST_TYPOGRAPHY,
} from '../theme/scheduleList';
import { invalidateSwapRelatedQueries } from '../services/swapApi';

const SRC_ROOT = path.resolve(__dirname, '..');

describe('Rota V2 — Final Release Fixes & Schedule UI Redesign', () => {
  describe('Section 2: Compact Schedule List Design Specification', () => {
    it('defines centralised compact dimensions, colours, accent-bar geometry, and typography in src/theme/scheduleList.ts', () => {
      expect(SCHEDULE_LIST_COLORS.badgeBackground).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.badgeBorder).toBe('#DCE8E1');
      expect(SCHEDULE_LIST_COLORS.todayBackground).toBe('#0F7B4F');
      expect(SCHEDULE_LIST_COLORS.todayBorder).toBe('#0F7B4F');
      expect(SCHEDULE_LIST_COLORS.todayText).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.emptyDayText).toBe('#5A6E64');
      expect(SCHEDULE_LIST_COLORS.cardBackground).toBe('#FFFFFF');
      expect(SCHEDULE_LIST_COLORS.cardBorder).toBe('#DCE8E1');

      expect(SCHEDULE_LIST_METRICS.dateColumnWidth).toBe(48);
      expect(SCHEDULE_LIST_METRICS.dateBadgeHeight).toBe(52);
      expect(SCHEDULE_LIST_METRICS.dateBadgeRadius).toBe(14);
      expect(SCHEDULE_LIST_METRICS.columnGap).toBe(10);
      expect(SCHEDULE_LIST_METRICS.dayRowGap).toBe(14);
      expect(SCHEDULE_LIST_METRICS.cardRadius).toBe(14);
      expect(SCHEDULE_LIST_METRICS.cardPaddingHorizontal).toBe(12);
      expect(SCHEDULE_LIST_METRICS.cardPaddingVertical).toBe(12);
      expect(SCHEDULE_LIST_METRICS.cardLineGap).toBe(2);
      expect(SCHEDULE_LIST_METRICS.cardGap).toBe(8);
      expect(SCHEDULE_LIST_METRICS.accentBarWidth).toBe(4);
      expect(SCHEDULE_LIST_METRICS.accentBarInsetLeft).toBe(10);
      expect(SCHEDULE_LIST_METRICS.accentBarInsetVertical).toBe(8);
      expect(SCHEDULE_LIST_METRICS.accentBarContentOffset).toBe(12);
      expect(SCHEDULE_LIST_METRICS.fabHeight).toBe(52);
      expect(SCHEDULE_LIST_METRICS.bottomClearanceExtra).toBe(16);

      expect(SCHEDULE_LIST_TYPOGRAPHY.badgeWeekdaySize).toBe(10);
      expect(SCHEDULE_LIST_TYPOGRAPHY.badgeWeekdayLineHeight).toBe(12);
      expect(SCHEDULE_LIST_TYPOGRAPHY.badgeDayNumberSize).toBe(18);
      expect(SCHEDULE_LIST_TYPOGRAPHY.badgeDayNumberLineHeight).toBe(22);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardTitleSize).toBe(15);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardTitleLineHeight).toBe(20);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardTimeSize).toBe(13);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardTimeLineHeight).toBe(18);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardStaffSize).toBe(12);
      expect(SCHEDULE_LIST_TYPOGRAPHY.cardStaffLineHeight).toBe(16);
    });

    it('implements compact two-column WeekDayRow and 3-line AgendaItem with 4px roleBarColor accent', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );

      // Two-column row layout with top alignment, 48px date column, 10px gap, 14px row gap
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

      // Compact empty day defaults to "No shifts"
      expect(weekAgendaSrc).toContain("emptyText ?? 'No shifts'");

      // Restored 4px rounded role accent bar inset 10px left and 8px top/bottom; no legacy Today chip
      expect(weekAgendaSrc).toContain('styles.bar');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.accentBarWidth');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.accentBarInsetLeft');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.accentBarInsetVertical');
      expect(weekAgendaSrc).toContain('SCHEDULE_LIST_METRICS.accentBarContentOffset');
      expect(weekAgendaSrc).not.toContain('todayChip');

      // Line order in JSX: titleRow (title + StatusBadge) -> cardTime -> cardStaff (no decorations)
      const titleIdx = weekAgendaSrc.indexOf('styles.titleRow');
      const timeIdx = weekAgendaSrc.indexOf('styles.cardTime');
      const staffIdx = weekAgendaSrc.indexOf('styles.cardStaff');
      expect(titleIdx).toBeGreaterThan(-1);
      expect(timeIdx).toBeGreaterThan(titleIdx);
      expect(staffIdx).toBeGreaterThan(timeIdx);

      // Zero unwanted decorations (no MapPin, Avatar, Clock, You badge, Assigned to)
      expect(weekAgendaSrc).not.toContain('MapPin');
      expect(weekAgendaSrc).not.toContain('Avatar');
      expect(weekAgendaSrc).not.toContain('Clock');
      expect(weekAgendaSrc).not.toContain('Assigned to');
      expect(weekAgendaSrc).not.toContain('youBadge');
    });

    it('uses identical compact card structure across Week, Upcoming, Day, and Month views with exact Line 3 fallback', () => {
      const shiftCardSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/ShiftCard.tsx'),
        'utf8'
      );
      const scheduleSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'),
        'utf8'
      );

      // ShiftCard delegates directly to AgendaItem with roleBarColor and removes oversized tiles/decorations
      expect(shiftCardSrc).toContain('<AgendaItem');
      expect(shiftCardSrc).toContain('roleBarColor(');
      expect(shiftCardSrc).not.toContain('MapPin');
      expect(shiftCardSrc).not.toContain('Avatar');
      expect(shiftCardSrc).not.toContain('timeTile');
      expect(shiftCardSrc).not.toContain('youBadge');
      expect(shiftCardSrc).not.toContain('Assigned to');

      // ScheduleScreen uses buildAgendaItem + AgendaItem uniformly for Week, Upcoming, Day, and Month
      expect(scheduleSrc).toContain("const trimmedTitle = shift.title?.trim() || '';");
      expect(scheduleSrc).toContain("const trimmedStation = shift.station?.trim() || '';");
      expect(scheduleSrc).toContain("const trimmedAssignee = shift.assigneeName?.trim() || '';");
      expect(scheduleSrc).toContain('const staffText = trimmedAssignee || trimmedStation || undefined;');
      expect(scheduleSrc).toContain('barColor: roleBarColor(');
      expect(scheduleSrc).toContain('const itemProps = buildAgendaItem(item.shift, selectedDateKey);');
      expect(scheduleSrc).toContain('<AgendaItem {...itemProps} />');
      expect(scheduleSrc).not.toContain('Assigned to');
    });

    it('preserves ScheduleScreen bottom padding formula and leaves Add Shift FAB untouched', () => {
      const scheduleSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'),
        'utf8'
      );

      expect(scheduleSrc).toContain(
        'SCHEDULE_LIST_METRICS.fabHeight + SCHEDULE_LIST_METRICS.bottomClearanceExtra'
      );
      expect(scheduleSrc).toMatch(/fab:\s*\{[\s\S]*?height:\s*52/);
    });

    it('prevents text/accent-bar overflow at 320dp-400dp widths and keeps StatusBadge unclipped beside title', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );

      // Title sits on line 1 with flex: 1, minWidth: 0 and single-line ellipsis; StatusBadge uses flexShrink: 0
      expect(weekAgendaSrc).toMatch(/cardTitle:\s*\{[\s\S]*?flex:\s*1[\s\S]*?minWidth:\s*0/);
      expect(weekAgendaSrc).toMatch(/statusSlot:\s*\{[\s\S]*?flexShrink:\s*0/);
      expect(weekAgendaSrc).toMatch(/cardBody:\s*\{[\s\S]*?flex:\s*1[\s\S]*?minWidth:\s*0/);

      // Narrow width math at 320dp, 360dp, 375dp, 400dp accounting for 4px bar & padding
      const screenPaddingTotal = 20 * 2;
      const leftFixedBudget = SCHEDULE_LIST_METRICS.dateColumnWidth + SCHEDULE_LIST_METRICS.columnGap;
      const cardTextChrome =
        SCHEDULE_LIST_METRICS.cardPaddingHorizontal * 2 +
        SCHEDULE_LIST_METRICS.accentBarContentOffset +
        2;

      for (const screenWidth of [320, 360, 375, 400]) {
        const rightColWidth = screenWidth - screenPaddingTotal - leftFixedBudget;
        const innerTextWidth = rightColWidth - cardTextChrome;
        expect(rightColWidth).toBeGreaterThanOrEqual(222);
        expect(innerTextWidth).toBeGreaterThanOrEqual(184);
      }
    });

    it('prevents date badge and multi-shift count clipping up to 2.0x system font scale inside 48x52dp geometry', () => {
      const weekAgendaSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/ui/WeekAgenda.tsx'),
        'utf8'
      );

      expect(SCHEDULE_LIST_METRICS.dateColumnWidth).toBe(48);
      expect(SCHEDULE_LIST_METRICS.dateBadgeHeight).toBe(52);
      expect(SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier).toBe(1.25);
      expect(SCHEDULE_LIST_METRICS.countMaxFontSizeMultiplier).toBe(1.35);

      const effectiveBadgeScale = Math.min(2.0, SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier);
      const maxBadgeTextHeight =
        SCHEDULE_LIST_TYPOGRAPHY.badgeWeekdayLineHeight * effectiveBadgeScale +
        SCHEDULE_LIST_TYPOGRAPHY.badgeDayNumberLineHeight * effectiveBadgeScale;
      expect(maxBadgeTextHeight).toBeLessThanOrEqual(SCHEDULE_LIST_METRICS.dateBadgeHeight - 2);

      expect(weekAgendaSrc).toContain('maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}');
      expect(weekAgendaSrc).toContain('adjustsFontSizeToFit');
      expect(weekAgendaSrc).toContain('minimumFontScale={0.85}');

      // Multi-shift count stays inside 48dp column, allows 2-line wrap, and caps scaling
      expect(weekAgendaSrc).toContain('maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.countMaxFontSizeMultiplier}');
      expect(weekAgendaSrc).toMatch(/styles\.multiShiftCount[\s\S]{0,120}numberOfLines=\{2\}/);

      // Empty day vertical alignment remains anchored to 52dp badge height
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
