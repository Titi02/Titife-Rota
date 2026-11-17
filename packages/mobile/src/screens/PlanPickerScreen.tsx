/**
 * Rota Mobile — PlanPickerScreen (Phase P9)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.2, Section 10.4 & Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import {
  Check,
  Plus,
  Minus,
  CreditCard,
  ShieldCheck,
  AlertTriangle,
  Clock,
  Sparkles,
  ArrowRight,
  Info,
} from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { spacing, radii, MIN_TOUCH_TARGET, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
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
  PlanTier,
  PlanDto,
  QuoteDto,
} from '../services/billingApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';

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
    includedSeats: 5,
    extraSeatCents: 1000,
  },
  {
    tier: 'BUSINESS',
    name: 'Business Plan',
    monthlyCents: 15000,
    includedSeats: 10,
    extraSeatCents: 1500,
  },
];

export const PlanPickerScreen: React.FC = () => {
  const { activeTeam, navigateTo, goBack } = useAuth();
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
        throw new Error(res.error?.message || 'Unable to load current subscription.');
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
        throw new Error(res.error?.message || 'Unable to calculate pricing quote.');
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
          throw new Error(res.error?.message || 'Unable to initiate checkout.');
        }
        return { kind: 'INITIAL' as const, data: res.data };
      } else {
        // Subscription modification flow using server quote
        if (!quote?.quoteId) {
          throw new Error('Valid pricing quote is required to update plan.');
        }
        const res = await changeSubscriptionPlan(teamId, { quoteId: quote.quoteId });
        if (!res.success || !res.data) {
          throw new Error(res.error?.message || 'Unable to apply plan modification.');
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
          await queryClient.invalidateQueries({
            queryKey: billingQueryKeys.subscription(teamId),
          });
          showToast({
            type: 'info',
            message: 'Downgrade scheduled for end of current billing cycle.',
          });
          navigateTo('billing');
        } else {
          await queryClient.invalidateQueries({
            queryKey: billingQueryKeys.subscription(teamId),
          });
          showToast({
            type: 'success',
            message: 'Plan and seat limits updated successfully.',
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

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.planPickerTitle}
        subtitle={activeTeam?.teamName || 'Workspace'}
        onBack={goBack}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isOffline && <OfflineBanner style={styles.bannerSpacing} />}

        {Boolean(actionError) && (
          <ErrorBanner
            message={actionError!}
            onDismiss={() => setActionError(null)}
            style={styles.bannerSpacing}
          />
        )}

        {/* ── Plan Tier Cards ── */}
        <View style={styles.plansContainer}>
          {plans.map((plan) => {
            const isSelected = plan.tier === selectedTier;
            const isCurrent = plan.tier === currentPlanTier;
            const isStarter = plan.tier === 'STARTER';

            return (
              <Pressable
                key={plan.tier}
                onPress={() => handleSelectTier(plan.tier)}
                accessibilityRole="button"
                accessibilityLabel={`${plan.name}, ${formatCentsToUsd(plan.monthlyCents)} per month`}
                style={({ pressed }) => [
                  styles.planCardWrapper,
                  { opacity: pressed ? 0.95 : 1 },
                ]}
              >
                <Card
                  variant={isSelected ? 'elevated' : 'outlined'}
                  style={{
                    ...styles.planCard,
                    borderColor: isSelected
                      ? theme.brand.accent
                      : theme.border.subtle,
                    borderWidth: isSelected ? 2 : 1,
                  }}
                >
                  <View style={styles.planCardTopRow}>
                    <View style={styles.planNameCol}>
                      <Text style={[styles.planTitle, { color: theme.text.primary }]}>
                        {plan.name}
                      </Text>
                      <Text style={[styles.planSeatsMeta, { color: theme.text.secondary }]}>
                        {plan.includedSeats} {strings.billing.seatsIncluded}
                        {plan.extraSeatCents
                          ? ` · ${formatCentsToUsd(plan.extraSeatCents)} ${strings.billing.perExtraSeat}`
                          : ' · Fixed seats'}
                      </Text>
                    </View>

                    <View style={styles.planBadgeWrap}>
                      {isCurrent && (
                        <StatusBadge label="Current" variant="neutral" size="sm" />
                      )}
                      <View
                        style={[
                          styles.radioCircle,
                          {
                            borderColor: isSelected
                              ? theme.brand.accent
                              : theme.border.default,
                            backgroundColor: isSelected
                              ? theme.brand.accent
                              : 'transparent',
                          },
                        ]}
                      >
                        {isSelected && (
                          <Check size={14} color={theme.action.primaryText} strokeWidth={3} />
                        )}
                      </View>
                    </View>
                  </View>

                  <View style={styles.planPriceRow}>
                    <Text
                      style={[
                        styles.planPriceText,
                        styles.tabularNums,
                        { color: theme.text.primary },
                      ]}
                    >
                      {formatCentsToUsd(plan.monthlyCents)}
                    </Text>
                    <Text style={[styles.planPriceSuffix, { color: theme.text.muted }]}>
                      {' '}
                      / month
                    </Text>
                  </View>
                </Card>
              </Pressable>
            );
          })}
        </View>

        {/* ── Seat Stepper (For Team & Business) ── */}
        <Card variant="elevated" style={styles.sectionCard}>
          <View style={styles.stepperHeaderRow}>
            <View style={styles.stepperTitleCol}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                {strings.billing.stepperTitle}
              </Text>
              <Text style={[styles.stepperSubText, { color: theme.text.secondary }]}>
                {selectedTier === 'STARTER'
                  ? 'Starter plan is fixed at 5 seats. Upgrade to Team or Business for flexible sizing.'
                  : `${includedSeats} seats included in base plan. Add extra seats as your staff grows.`}
              </Text>
            </View>

            <View style={styles.stepperControls}>
              <Pressable
                onPress={handleDecrementSeats}
                disabled={selectedTier === 'STARTER' || extraSeats <= 0 || isBelowCurrentSeats}
                accessibilityRole="button"
                accessibilityLabel="Decrease seat count"
                style={({ pressed }) => [
                  styles.stepperButton,
                  {
                    backgroundColor: theme.surface.inset,
                    borderColor: theme.border.default,
                    opacity:
                      selectedTier === 'STARTER' || extraSeats <= 0 || isBelowCurrentSeats
                        ? 0.4
                        : pressed
                          ? 0.7
                          : 1,
                  },
                ]}
              >
                <Minus size={18} color={theme.text.primary} strokeWidth={2} />
              </Pressable>

              <View style={styles.stepperCountWrap}>
                <Text
                  style={[
                    styles.stepperTotalText,
                    styles.tabularNums,
                    { color: theme.text.primary },
                  ]}
                >
                  {totalSelectedSeats}
                </Text>
                <Text style={[styles.stepperExtraLabel, { color: theme.text.muted }]}>
                  {extraSeats > 0 ? `(+${extraSeats} extra)` : 'total'}
                </Text>
              </View>

              <Pressable
                onPress={handleIncrementSeats}
                disabled={selectedTier === 'STARTER'}
                accessibilityRole="button"
                accessibilityLabel="Increase seat count"
                style={({ pressed }) => [
                  styles.stepperButton,
                  {
                    backgroundColor: theme.surface.inset,
                    borderColor: theme.border.default,
                    opacity: selectedTier === 'STARTER' ? 0.4 : pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Plus size={18} color={theme.text.primary} strokeWidth={2} />
              </Pressable>
            </View>
          </View>

          {isBelowCurrentSeats && (
            <View
              style={[
                styles.warningBox,
                {
                  backgroundColor: theme.semantic.warning.bg,
                  borderColor: theme.semantic.warning.border,
                },
              ]}
            >
              <AlertTriangle
                size={16}
                color={theme.semantic.warning.text}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.warningText,
                  { color: theme.semantic.warning.text },
                ]}
              >
                Your team currently has {currentSeatsUsed} active member{currentSeatsUsed === 1 ? '' : 's'}.{' '}
                {strings.billing.stepperMinNotice}
              </Text>
            </View>
          )}
        </Card>

        {/* ── Live Proration Quote Card ── */}
        <Card variant="elevated" style={styles.sectionCard}>
          <View style={styles.quoteHeaderRow}>
            <Sparkles size={18} color={theme.brand.accent} strokeWidth={2} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.billing.quoteSummaryTitle}
            </Text>
          </View>

          {quoteQuery.isLoading ? (
            <ListSkeleton count={2} variant="activity" />
          ) : isBelowCurrentSeats ? (
            <Text style={[styles.quotePendingText, { color: theme.text.secondary }]}>
              Adjust seat count above {currentSeatsUsed} members to view pricing quote.
            </Text>
          ) : quote ? (
            <View style={styles.quoteDetailsWrap}>
              <View style={styles.quoteRow}>
                <Text style={[styles.quoteLabel, { color: theme.text.secondary }]}>
                  {strings.billing.quoteDueNow}
                </Text>
                <Text
                  style={[
                    styles.quoteDueNowValue,
                    styles.tabularNums,
                    { color: theme.text.primary },
                  ]}
                >
                  {formatCentsToUsd(quote.chargeNowCents)}
                </Text>
              </View>

              {quote.creditCents > 0 && (
                <View style={styles.quoteRow}>
                  <Text style={[styles.quoteLabel, { color: theme.text.muted }]}>
                    {strings.billing.quoteCreditApplied}
                  </Text>
                  <Text
                    style={[
                      styles.quoteCreditValue,
                      styles.tabularNums,
                      { color: theme.semantic.success.text },
                    ]}
                  >
                    -{formatCentsToUsd(quote.creditCents)}
                  </Text>
                </View>
              )}

              <View style={styles.quoteRow}>
                <Text style={[styles.quoteLabel, { color: theme.text.muted }]}>
                  {strings.billing.quoteNextRenewal}
                </Text>
                <Text
                  style={[
                    styles.quoteRenewalValue,
                    styles.tabularNums,
                    { color: theme.text.primary },
                  ]}
                >
                  {formatCentsToUsd(quote.nextRenewalCents)} / mo
                </Text>
              </View>

              <View style={[styles.quoteDivider, { backgroundColor: theme.border.subtle }]} />

              <View style={styles.quoteMetaRow}>
                <Info size={14} color={theme.text.muted} strokeWidth={2} />
                <Text style={[styles.quoteTimingText, { color: theme.text.secondary }]}>
                  {quote.effective === 'NOW'
                    ? strings.billing.quoteEffectiveImmediate
                    : strings.billing.quoteEffectivePeriodEnd}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={[styles.quotePendingText, { color: theme.text.muted }]}>
              Select a plan to calculate live pricing.
            </Text>
          )}

          {/* Action CTA */}
          <View style={styles.ctaContainer}>
            <Button
              accessibilityLabel={
                checkoutMutation.isPending
                  ? strings.billing.checkoutOpening
                  : currentSub && currentSub.status === 'ACTIVE'
                    ? strings.billing.confirmPlanChange
                    : strings.billing.proceedToCheckout
              }
              label={
                checkoutMutation.isPending
                  ? strings.billing.checkoutOpening
                  : currentSub && currentSub.status === 'ACTIVE'
                    ? strings.billing.confirmPlanChange
                    : strings.billing.proceedToCheckout
              }
              variant="primary"
              size="lg"
              isDisabled={!canProceed}
              isLoading={checkoutMutation.isPending}
              leftIcon={<CreditCard size={18} color={theme.action.primaryText} strokeWidth={2} />}
              onPress={() => checkoutMutation.mutate()}
            />

            {isCurrentSelectionActive && (
              <Text style={[styles.currentActiveHint, { color: theme.text.muted }]}>
                This matches your current active plan and seat allocation.
              </Text>
            )}
          </View>
        </Card>

        <View style={styles.bottomSpacer} />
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
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[8],
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    width: '100%',
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  plansContainer: {
    gap: spacing[3],
    marginBottom: spacing[4],
  },
  planCardWrapper: {
    width: '100%',
  },
  planCard: {
    padding: spacing[4],
    borderRadius: radii.lg,
  },
  planCardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing[2],
  },
  planNameCol: {
    flex: 1,
  },
  planTitle: {
    ...typography.headline,
    fontWeight: '700',
    marginBottom: 2,
  },
  planSeatsMeta: {
    ...typography.meta,
  },
  planBadgeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: spacing[1],
  },
  planPriceText: {
    ...typography.title1,
    fontSize: 24,
    fontWeight: '800',
  },
  planPriceSuffix: {
    ...typography.body,
    fontWeight: '500',
  },
  sectionCard: {
    padding: spacing[4],
    borderRadius: radii.lg,
    marginBottom: spacing[4],
  },
  sectionTitle: {
    ...typography.headline,
    fontWeight: '700',
  },
  stepperHeaderRow: {
    gap: spacing[3],
  },
  stepperTitleCol: {
    gap: 2,
  },
  stepperSubText: {
    ...typography.meta,
    lineHeight: 18,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    paddingVertical: spacing[2],
  },
  stepperButton: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperCountWrap: {
    alignItems: 'center',
    minWidth: 80,
  },
  stepperTotalText: {
    ...typography.title1,
    fontSize: 28,
    fontWeight: '800',
  },
  stepperExtraLabel: {
    ...typography.caption,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginTop: spacing[3],
  },
  warningText: {
    ...typography.caption,
    flex: 1,
    lineHeight: 16,
  },
  quoteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  quotePendingText: {
    ...typography.body,
    fontStyle: 'italic',
    paddingVertical: spacing[2],
  },
  quoteDetailsWrap: {
    gap: spacing[2],
  },
  quoteRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  quoteLabel: {
    ...typography.body,
  },
  quoteDueNowValue: {
    ...typography.title1,
    fontSize: 22,
    fontWeight: '800',
  },
  quoteCreditValue: {
    ...typography.headline,
    fontWeight: '600',
  },
  quoteRenewalValue: {
    ...typography.headline,
    fontWeight: '600',
  },
  quoteDivider: {
    height: 1,
    marginVertical: spacing[2],
  },
  quoteMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[2],
  },
  quoteTimingText: {
    ...typography.meta,
  },
  ctaContainer: {
    marginTop: spacing[4],
    gap: spacing[2],
  },
  currentActiveHint: {
    ...typography.caption,
    textAlign: 'center',
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
  bottomSpacer: {
    height: spacing[6],
  },
});
