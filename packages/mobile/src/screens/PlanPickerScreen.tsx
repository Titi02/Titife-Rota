/**
 * Rota Mobile, PlanPickerScreen (redesign: design-reference PlanPicker)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.2, Section 10.4 & Section 12.2
 *
 * Plan tier radio cards (price, included seats, extra-seat price, Current badge), the additional
 * seats stepper with the seat floor, the mint pricing quote, and the checkout / plan-change action.
 * The billing API has no annual interval (plans are monthly; quote and checkout take only tier and
 * extra seats), so the design's Monthly / Annual toggle is not shown (REDESIGN_HANDOFF.md section 12).
 * Money stays in integer cents: base + extraSeats x rate is summed in cents and formatted only for
 * display. Queries, the seat floor, the server quote and checkout hand-off are unchanged.
 */

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { AlertTriangle, ArrowRight, Info, Users } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { layout, radii, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
import { isOwnerRole } from '../utils/roles';

import {
  billingQueryKeys,
  fetchAvailablePlans,
  fetchTeamSubscription,
  fetchSubscriptionQuote,
  initiateCheckout,
  changeSubscriptionPlan,
  formatCentsToUsd,
  formatBillingApiErrorMessage,
  setActiveCheckoutSession,
  captureCheckoutSessionIdentity,
  PlanTier,
  PlanDto,
} from '../services/billingApi';
import { queryKeys as teamQueryKeys } from '../state/queryClient';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Banner } from '../components/ui/Banner';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { RadioCard } from '../components/ui/RadioCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Stepper } from '../components/ui/Stepper';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { ConfirmModal } from '../components/ui/ConfirmModal';

const FALLBACK_PLANS: PlanDto[] = [
  {
    tier: 'STARTER',
    name: 'Starter Plan',
    monthlyCents: 2000,
    includedSeats: 5,
    extraSeatCents: null,
  },
  {
    tier: 'TEAM',
    name: 'Team Plan',
    monthlyCents: 5000,
    includedSeats: 15,
    extraSeatCents: 300,
  },
  {
    tier: 'BUSINESS',
    name: 'Business Plan',
    monthlyCents: 12000,
    includedSeats: 40,
    extraSeatCents: 200,
  },
];

function formatPeriodEndDate(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return 'end of billing period';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'end of billing period';
  try {
    return getCachedDateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: timeZone || 'UTC',
    }).format(d);
  } catch {
    return d.toLocaleDateString();
  }
}

export const PlanPickerScreen: React.FC = () => {
  const {
    activeTeam,
    userTimeZone,
    navigateTo,
    goBack,
    getSessionIdentity,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId || '';
  const isOwner = isOwnerRole(activeTeam?.role);

  // ── Plan Selection State ──
  const [selectedTier, setSelectedTier] = useState<PlanTier>('TEAM');
  const [extraSeats, setExtraSeats] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showDowngradeModal, setShowDowngradeModal] = useState<boolean>(false);

  // ── Queries ──
  const plansQuery = useQuery({
    queryKey: billingQueryKeys.plans,
    queryFn: async () => {
      const res = await fetchAvailablePlans();
      if (!res.success || !res.data) {
        return { plans: FALLBACK_PLANS };
      }
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });

  const subscriptionQuery = useQuery({
    queryKey: billingQueryKeys.subscription(teamId),
    queryFn: async () => {
      const res = await fetchTeamSubscription(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.loadSubscriptionFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  const currentSub = subscriptionQuery.data;
  const currentSeatsUsed = currentSub?.seatsUsed ?? 1;
  const currentPlanTier = currentSub?.planTier ?? null;

  // Sync initial tier selection with existing subscription
  useEffect(() => {
    if (currentSub?.planTier) {
      setSelectedTier(currentSub.planTier);
      setExtraSeats(currentSub.extraSeats ?? 0);
    }
  }, [currentSub?.planTier, currentSub?.extraSeats]);

  const plans = plansQuery.data?.plans || FALLBACK_PLANS;
  const selectedPlan = plans.find((p) => p.tier === selectedTier) || plans[0];
  const includedSeats = selectedPlan?.includedSeats ?? 5;
  const totalSelectedSeats = includedSeats + extraSeats;

  // Validate minimum seats constraint against current active members
  const isBelowCurrentSeats = totalSelectedSeats < currentSeatsUsed;

  // Reset extra seats when switching to Starter (Starter allows exactly 0 extra seats)
  const handleSelectTier = (tier: PlanTier) => {
    setActionError(null);
    setSelectedTier(tier);
    if (tier === 'STARTER') {
      setExtraSeats(0);
    } else {
      const plan = plans.find((p) => p.tier === tier);
      const inc = plan?.includedSeats ?? 5;
      if (inc + extraSeats < currentSeatsUsed) {
        setExtraSeats(Math.max(0, currentSeatsUsed - inc));
      }
    }
  };

  const handleIncrementSeats = () => {
    setActionError(null);
    if (selectedTier === 'STARTER') return;
    setExtraSeats((prev) => prev + 1);
  };

  const handleDecrementSeats = () => {
    setActionError(null);
    if (selectedTier === 'STARTER') return;
    if (extraSeats <= 0) return;
    if (totalSelectedSeats - 1 < currentSeatsUsed) return;
    setExtraSeats((prev) => Math.max(0, prev - 1));
  };

  // ── Proration Quote Query ──
  const quoteQuery = useQuery({
    queryKey: ['billing', 'quote', teamId, selectedTier, extraSeats],
    queryFn: async () => {
      const res = await fetchSubscriptionQuote(teamId, {
        planTier: selectedTier,
        extraSeats,
      });
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.quoteFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner && !isBelowCurrentSeats && !isOffline),
    staleTime: 60 * 1000,
  });

  const quote = quoteQuery.data;

  // ── Mutation: Initiate Checkout or Apply Subscription Change ──
  const checkoutMutation = useMutation({
    mutationFn: async () => {
      setActionError(null);
      const hasActiveSub =
        currentSub &&
        currentSub.status !== 'NO_SUBSCRIPTION' &&
        currentSub.status !== 'CANCELED';

      if (!hasActiveSub) {
        // Initial subscription checkout flow
        const res = await initiateCheckout(teamId, {
          planTier: selectedTier,
          extraSeats,
        });
        if (!res.success || !res.data) {
          throw new Error(res.error?.message || strings.billing.checkoutFailed);
        }
        return { kind: 'INITIAL' as const, data: res.data };
      } else {
        // Subscription modification flow using server quote
        if (!quote?.quoteId) {
          throw new Error(strings.billing.quoteRequired);
        }
        const res = await changeSubscriptionPlan(teamId, { quoteId: quote.quoteId });
        if (!res.success || !res.data) {
          throw new Error(res.error?.message || strings.billing.changeFailed);
        }
        return { kind: 'CHANGE' as const, data: res.data };
      }
    },
    onSuccess: async (result) => {
      if (result.kind === 'INITIAL') {
        const { paymentAttemptId, reference, checkoutUrl } = result.data;
        setActiveCheckoutSession({
          paymentAttemptId,
          reference,
          teamId,
          ...captureCheckoutSessionIdentity(getSessionIdentity()),
        });

        try {
          if (Platform.OS !== 'web' && typeof WebBrowser.openBrowserAsync === 'function') {
            await WebBrowser.openBrowserAsync(checkoutUrl);
          } else {
            await Linking.openURL(checkoutUrl);
          }
        } catch {
          await Linking.openURL(checkoutUrl).catch(() => { });
        }

        navigateTo('checkout_return', { reference });
      } else {
        const changeResult = result.data;
        if (changeResult.result === 'PAYMENT_REQUIRED' && changeResult.checkoutUrl) {
          const paymentAttemptId = changeResult.paymentAttemptId || '';
          const reference = changeResult.reference || '';
          setActiveCheckoutSession({
            paymentAttemptId,
            reference,
            teamId,
            ...captureCheckoutSessionIdentity(getSessionIdentity()),
          });

          try {
            if (Platform.OS !== 'web' && typeof WebBrowser.openBrowserAsync === 'function') {
              await WebBrowser.openBrowserAsync(changeResult.checkoutUrl);
            } else {
              await Linking.openURL(changeResult.checkoutUrl);
            }
          } catch {
            await Linking.openURL(changeResult.checkoutUrl).catch(() => { });
          }

          navigateTo('checkout_return', { reference });
        } else if (changeResult.result === 'SCHEDULED') {
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.subscription(teamId),
            }),
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.ledger(teamId),
            }),
            queryClient.invalidateQueries({
              queryKey: teamQueryKeys.teamDetails(teamId),
            }),
            refreshUserProfileAndTeams(),
          ]);
          showToast({
            type: 'info',
            message: strings.billing.downgradeScheduledToast,
          });
          navigateTo('billing');
        } else {
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.subscription(teamId),
            }),
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.ledger(teamId),
            }),
            queryClient.invalidateQueries({
              queryKey: teamQueryKeys.teamDetails(teamId),
            }),
            refreshUserProfileAndTeams(),
          ]);
          showToast({
            type: 'success',
            message: strings.billing.planUpdatedToast,
          });
          navigateTo('billing');
        }
      }
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const isCurrentSelectionActive =
    currentPlanTier === selectedTier &&
    (currentSub?.extraSeats ?? 0) === extraSeats;

  const canProceed =
    !isOffline &&
    !isBelowCurrentSeats &&
    !isCurrentSelectionActive &&
    !checkoutMutation.isPending &&
    (Boolean(quote) || (!currentSub || currentSub.status === 'NO_SUBSCRIPTION'));

  // Display-only price breakdown, summed in integer cents.
  const baseCents = selectedPlan?.monthlyCents ?? 0;
  const extraEachCents = selectedPlan?.extraSeatCents ?? 0;
  const extraTotalCents = extraEachCents * extraSeats;
  const totalCents = quote?.nextRenewalCents ?? baseCents + extraTotalCents;
  const seatFloor = Math.max(0, currentSeatsUsed - includedSeats);

  const isScheduledDowngrade = quote?.effective === 'PERIOD_END' || quote?.kind === 'PLAN_DOWNGRADE';
  const isSeatReduction = quote?.effective === 'NOW' && quote?.kind === 'SEAT_REDUCTION';
  const effectiveDateLabel = formatPeriodEndDate(quote?.currentPeriodEnd ?? currentSub?.currentPeriodEnd, userTimeZone);

  const ctaLabel = checkoutMutation.isPending
    ? strings.billing.checkoutOpening
    : isScheduledDowngrade
      ? strings.billing.scheduleDowngradeAction
      : currentSub && currentSub.status === 'ACTIVE'
        ? strings.billing.confirmPlanChange
        : strings.billing.proceedToCheckout;

  const handlePressProceed = () => {
    if (isScheduledDowngrade) {
      setShowDowngradeModal(true);
      return;
    }
    checkoutMutation.mutate();
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.planPickerTitle}
        subtitle={strings.billing.planPickerSubtitle}
        onBack={goBack}
        backLabel={strings.billing.screenTitle.toLowerCase()}
      />

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {isOffline ? <OfflineBanner /> : null}

        {actionError ? <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} /> : null}

        {/* Plan tiers */}
        <View style={styles.tiers} accessibilityRole="radiogroup" accessibilityLabel={strings.billing.planTierA11y}>
          {plans.map((plan) => {
            const isSelected = plan.tier === selectedTier;
            const isCurrent = plan.tier === currentPlanTier;
            const price = formatCentsToUsd(plan.monthlyCents);
            return (
              <RadioCard
                key={plan.tier}
                size="large"
                title={plan.name}
                selected={isSelected}
                onPress={() => handleSelectTier(plan.tier)}
                accessibilityLabel={strings.billing.planCardA11y(plan.name, price, isCurrent)}
              >
                <View style={styles.priceRow}>
                  <Text style={[styles.price, styles.tabularNums, { color: theme.text.primary }]}>{price}</Text>
                  <Text style={[styles.per, { color: theme.text.muted }]}>{strings.billing.perMonthShort}</Text>
                  {isCurrent ? <StatusBadge label={strings.billing.planCurrentBadge} variant="neutral" /> : null}
                </View>
                <View style={styles.chips}>
                  <View style={[styles.chip, { backgroundColor: isSelected ? theme.surface.card : theme.surface.sunken }]}>
                    <Users size={12} color={isSelected ? theme.action.link : theme.text.tab} strokeWidth={2.4} />
                    <Text style={[styles.chipText, { color: isSelected ? theme.action.link : theme.text.tab }]}>
                      {strings.billing.includedSeatsChip(plan.includedSeats)}
                    </Text>
                  </View>
                  <View style={[styles.chip, { backgroundColor: isSelected ? theme.surface.card : theme.surface.sunken }]}>
                    <Text style={[styles.chipText, styles.tabularNums, { color: isSelected ? theme.action.link : theme.text.tab }]}>
                      {plan.extraSeatCents
                        ? strings.billing.extraSeatChip(formatCentsToUsd(plan.extraSeatCents))
                        : strings.billing.fixedSeatsChip}
                    </Text>
                  </View>
                </View>
              </RadioCard>
            );
          })}
        </View>

        {/* Additional seats */}
        <Card variant="outlined" style={styles.seatCard}>
          <View style={styles.seatRow}>
            <View style={styles.seatText}>
              <Text style={[styles.cardTitle, { color: theme.text.primary }]}>{strings.billing.additionalSeatsTitle}</Text>
              <Text style={[styles.meta, styles.tabularNums, { color: theme.text.muted }]}>
                {strings.billing.seatsTotal(totalSelectedSeats)}
              </Text>
            </View>
            <Stepper
              value={extraSeats}
              onChange={(next) => (next > extraSeats ? handleIncrementSeats() : handleDecrementSeats())}
              min={seatFloor}
              label={strings.billing.seatsStepperLabel}
              decreaseLabel={strings.billing.removeSeat}
              increaseLabel={strings.billing.addSeat}
              isDisabled={selectedTier === 'STARTER'}
            />
          </View>
          {isBelowCurrentSeats ? (
            <Banner
              tone="warning"
              icon={AlertTriangle}
              message={strings.billing.belowFloorWarning(currentSeatsUsed)}
            />
          ) : (
            <Text style={[styles.meta, { color: theme.text.muted }]}>
              {selectedTier === 'STARTER'
                ? strings.billing.starterFixedNote
                : strings.billing.seatFloorNote(currentSeatsUsed)}
            </Text>
          )}
        </Card>

        {isScheduledDowngrade ? (
          <Banner
            tone="warning"
            icon={AlertTriangle}
            title={strings.billing.downgradeNoticeTitle}
            message={`${strings.billing.downgradeEffectiveLine(effectiveDateLabel)} ${strings.billing.downgradeRenewalLine(formatCentsToUsd(quote?.nextRenewalCents ?? 0))}\n\n${strings.billing.downgradeCapacityWarning(totalSelectedSeats, currentSeatsUsed)}`}
          />
        ) : isSeatReduction ? (
          <Banner
            tone="info"
            icon={Info}
            title={strings.billing.seatReductionTitle}
            message={strings.billing.seatReductionNotice(formatCentsToUsd(quote?.creditCents ?? 0))}
          />
        ) : null}

        {/* Pricing quote */}
        <Card variant="mint" style={styles.quoteCard} accessibilityLabel={strings.billing.quoteSummaryTitle}>
          <Text style={[styles.quoteTitle, { color: theme.brand.subtleText }]}>{strings.billing.quoteSummaryTitle}</Text>
          <View style={styles.quoteRow}>
            <Text style={[styles.quoteLabel, { color: theme.text.primary }]}>
              {strings.billing.quoteBaseLine(selectedPlan?.name ?? '')}
            </Text>
            <Text style={[styles.quoteValue, styles.tabularNums, { color: theme.text.primary }]}>{formatCentsToUsd(baseCents)}</Text>
          </View>
          {extraEachCents > 0 ? (
            <View style={styles.quoteRow}>
              <Text style={[styles.quoteLabel, { color: theme.text.primary }]}>
                {strings.billing.quoteExtraLine(extraSeats, formatCentsToUsd(extraEachCents))}
              </Text>
              <Text style={[styles.quoteValue, styles.tabularNums, { color: theme.text.primary }]}>
                {formatCentsToUsd(extraTotalCents)}
              </Text>
            </View>
          ) : null}
          <View style={[styles.divider, { backgroundColor: theme.brand.subtleBorder }]} />
          <View style={styles.quoteRow}>
            <Text style={[styles.quoteTotalLabel, { color: theme.text.primary }]}>{strings.billing.quoteTotalPerMonth}</Text>
            <Text style={[styles.quoteTotal, styles.tabularNums, { color: theme.text.primary }]}>{formatCentsToUsd(totalCents)}</Text>
          </View>

          {quoteQuery.isLoading ? (
            <ListSkeleton count={1} variant="activity" />
          ) : isBelowCurrentSeats ? (
            <Text style={[styles.meta, { color: theme.brand.subtleText }]}>{strings.billing.quoteAdjustSeats(currentSeatsUsed)}</Text>
          ) : quote ? (
            <View style={styles.serverQuote}>
              <View style={styles.quoteRow}>
                <Text style={[styles.quoteLabel, { color: theme.text.primary }]}>{strings.billing.quoteDueNow}</Text>
                <Text style={[styles.quoteValue, styles.tabularNums, { color: theme.text.primary }]}>
                  {formatCentsToUsd(quote.chargeNowCents)}
                </Text>
              </View>
              {quote.creditCents > 0 ? (
                <View style={styles.quoteRow}>
                  <Text style={[styles.quoteLabel, { color: theme.brand.subtleText }]}>{strings.billing.quoteCreditApplied}</Text>
                  <Text style={[styles.quoteValue, styles.tabularNums, { color: theme.semantic.success.text }]}>
                    -{formatCentsToUsd(quote.creditCents)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.noteRow}>
                <Info size={14} color={theme.brand.subtleText} strokeWidth={2} />
                <Text style={[styles.meta, { color: theme.brand.subtleText }]}>
                  {isScheduledDowngrade
                    ? strings.billing.downgradeEffectiveLine(effectiveDateLabel)
                    : quote.effective === 'NOW'
                      ? strings.billing.quoteEffectiveImmediate
                      : strings.billing.quoteEffectivePeriodEnd}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={[styles.meta, { color: theme.brand.subtleText }]}>{strings.billing.quoteSelectPlan}</Text>
          )}
          <Text style={[styles.meta, { color: theme.brand.subtleText }]}>{strings.billing.quoteRenewsMonthly}</Text>
        </Card>

        <Button
          accessibilityLabel={ctaLabel}
          label={ctaLabel}
          variant="primary"
          size="lg"
          isDisabled={!canProceed}
          isLoading={checkoutMutation.isPending}
          rightIcon={<ArrowRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
          onPress={handlePressProceed}
        />

        <ConfirmModal
          visible={showDowngradeModal}
          title={strings.billing.confirmDowngradeTitle}
          message={strings.billing.confirmDowngradeMessage(
            selectedPlan?.name ?? '',
            effectiveDateLabel,
            totalSelectedSeats,
            currentSeatsUsed,
            formatCentsToUsd(quote?.nextRenewalCents ?? 0)
          )}
          confirmLabel={strings.billing.confirmDowngradeAction}
          cancelLabel={strings.billing.cancelDowngradeAction}
          variant="default"
          icon={AlertTriangle}
          isLoading={checkoutMutation.isPending}
          onConfirm={() => {
            setShowDowngradeModal(false);
            checkoutMutation.mutate();
          }}
          onCancel={() => setShowDowngradeModal(false)}
        />

        {isCurrentSelectionActive ? (
          <Text style={[styles.meta, styles.centered, { color: theme.text.muted }]}>{strings.billing.currentSelectionHint}</Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  tiers: {
    gap: spacing[3],
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
    marginTop: 4,
  },
  price: {
    ...typography.figure,
    fontSize: 20,
    lineHeight: 26,
  },
  per: {
    ...typography.meta,
    marginRight: spacing[2],
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: spacing[2],
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 24,
    paddingHorizontal: 9,
    borderRadius: radii.pill,
  },
  chipText: {
    ...typography.meta,
    fontWeight: '500',
  },
  seatCard: {
    borderRadius: 18,
    padding: 14,
    gap: 10,
  },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  seatText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...typography.cardTitle,
  },
  meta: {
    ...typography.meta,
    flexShrink: 1,
  },
  centered: {
    textAlign: 'center',
  },
  quoteCard: {
    borderRadius: radii.group,
    gap: 10,
  },
  quoteTitle: {
    ...typography.label,
  },
  quoteRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing[3],
  },
  quoteLabel: {
    ...typography.body,
    flexShrink: 1,
  },
  quoteValue: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  divider: {
    height: 1,
  },
  quoteTotalLabel: {
    ...typography.bodyMedium,
    fontWeight: '700',
  },
  quoteTotal: {
    ...typography.figure,
    fontSize: 28,
    lineHeight: 32,
  },
  serverQuote: {
    gap: spacing[2],
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
