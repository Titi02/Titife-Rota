/**
 * Rota Mobile, BillingScreen (redesign: design-reference Billing)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 12.2
 *
 * Status banners (grace with Retry payment, restricted, scheduled cancellation, scheduled plan
 * change), the mint current-subscription card, seat usage, "Change plan or seats", the billing
 * ledger, and Cancel subscription with a confirm sheet. Queries, mutations, checkout hand-off and
 * the Owner-only guard are unchanged. Money stays in integer cents and is formatted for display only.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { AlertTriangle, ArrowRight, Clock, CreditCard, Layers, Receipt, ShieldAlert, XCircle } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { layout, radii, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
import { isOwnerRole, normalizeTeamAccessState, resetTeamAccessRefreshTracker } from '../utils/roles';
import {
  BILLING_LEDGER_PAGE_SIZE,
  getNextLedgerPageParam,
  mergeLedgerPages,
} from '../utils/ledgerPagination';

import {
  billingQueryKeys,
  fetchTeamSubscription,
  fetchPendingCheckout,
  resumePendingCheckout,
  verifyPayment,
  fetchBillingLedger,
  cancelSubscription,
  cancelScheduledDowngrade,
  retrySubscriptionPayment,
  formatCentsToUsd,
  formatBillingApiErrorMessage,
  setActiveCheckoutSession,
  captureCheckoutSessionIdentity,
  LedgerKind,
} from '../services/billingApi';
import { queryKeys as teamQueryKeys } from '../state/queryClient';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Banner } from '../components/ui/Banner';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge, BadgeVariant } from '../components/ui/StatusBadge';
import { SeatUsageIndicator } from '../components/ui/SeatUsageIndicator';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { IconTile } from '../components/ui/IconTile';
import { ListGroup, ListRow } from '../components/ui/ListGroup';

function getSubscriptionStatusBadge(status: string): { label: string; variant: BadgeVariant } {
  const label = strings.billing.statusLabel[status] ?? strings.billing.statusLabel.NO_SUBSCRIPTION;
  switch (status) {
    case 'ACTIVE':
      return { label, variant: 'success' };
    case 'GRACE':
    case 'PAST_DUE':
      return { label, variant: 'warning' };
    case 'RESTRICTED':
      return { label, variant: 'error' };
    default:
      return { label, variant: 'neutral' };
  }
}

function getLedgerKindBadge(kind: LedgerKind): { label: string; variant: BadgeVariant } {
  const label = strings.billing.ledgerKind[kind] ?? kind;
  switch (kind) {
    case 'PAYMENT':
      return { label, variant: 'success' };
    case 'CHARGE':
      return { label, variant: 'brand' };
    case 'REFUND':
      return { label, variant: 'warning' };
    case 'DISPUTE':
      return { label, variant: 'error' };
    case 'CREDIT':
    default:
      return { label, variant: 'neutral' };
  }
}

function formatIsoDate(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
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

function formatGraceDaysRemaining(graceEndsAtIso: string | null): string {
  if (!graceEndsAtIso) return '3 days';
  const endMs = new Date(graceEndsAtIso).getTime();
  const nowMs = Date.now();
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return '0 hours';
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours < 24) {
    return `${Math.max(1, hours)} hour${hours === 1 ? '' : 's'}`;
  }
  const days = Math.ceil(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export const BillingScreen: React.FC = () => {
  const {
    activeTeam,
    userTimeZone,
    navigateTo,
    goBack,
    getSessionIdentity,
    refreshUserProfileAndTeams,
    syncActiveTeamAccessState,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const isFocused = useIsFocused();
  const wasFocusedRef = useRef(false);
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId || '';
  const isOwner = isOwnerRole(activeTeam?.role);

  // ── Modals & Actions State ──
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showCancelDowngradeModal, setShowCancelDowngradeModal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // ── Queries ──
  const subscriptionQuery = useQuery({
    queryKey: billingQueryKeys.subscription(teamId),
    queryFn: async () => {
      const res = await fetchTeamSubscription(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.subscriptionLoadFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  const ledgerQuery = useInfiniteQuery({
    queryKey: billingQueryKeys.ledger(teamId),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await fetchBillingLedger(teamId, {
        limit: BILLING_LEDGER_PAGE_SIZE,
        cursor: pageParam,
      });
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.ledgerLoadFailed);
      }
      return res.data;
    },
    getNextPageParam: (lastPage) => getNextLedgerPageParam(lastPage),
    enabled: Boolean(teamId && isOwner),
  });

  const pendingCheckoutQuery = useQuery({
    queryKey: billingQueryKeys.pendingCheckout(teamId),
    queryFn: async () => {
      const res = await fetchPendingCheckout(teamId);
      if (!res.success || !res.data) {
        return { hasPendingCheckout: false, pendingCheckout: null };
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  // Track one-shot silent verification per pending attempt to clear stale "Resume payment"
  // banners when Flutterwave already completed payment before webhook settlement.
  const autoVerifiedAttemptIdRef = useRef<string | null>(null);

  // Automatically refresh billing state when returning to BillingScreen (e.g. from CheckoutReturn).
  useEffect(() => {
    const wasFocused = wasFocusedRef.current;
    wasFocusedRef.current = isFocused;
    if (isFocused && !wasFocused && teamId && isOwner && !isOffline) {
      autoVerifiedAttemptIdRef.current = null;
      void Promise.all([
        subscriptionQuery.refetch(),
        pendingCheckoutQuery.refetch(),
        ledgerQuery.refetch(),
      ]);
    }
  }, [isFocused, teamId, isOwner, isOffline, subscriptionQuery.refetch, pendingCheckoutQuery.refetch, ledgerQuery.refetch]);

  // Synchronize shared AuthContext & teamDetails entitlement whenever fresh server subscription
  // status differs from the cached activeTeam state (prevents stale inactive warnings).
  useEffect(() => {
    const rawStatus = subscriptionQuery.data?.status;
    if (!teamId || !rawStatus) return;
    const normalized = normalizeTeamAccessState(rawStatus);
    if (normalized === 'UNKNOWN') return;
    if (activeTeam?.teamId === teamId && activeTeam.accessState !== normalized) {
      resetTeamAccessRefreshTracker(teamId);
      syncActiveTeamAccessState?.(teamId, normalized);
      void queryClient.invalidateQueries({
        queryKey: teamQueryKeys.teamDetails(teamId),
        refetchType: 'all',
      });
    }
  }, [teamId, subscriptionQuery.data?.status, activeTeam?.teamId, activeTeam?.accessState, syncActiveTeamAccessState, queryClient]);

  // ── Mutations ──
  const cancelDowngradeMutation = useMutation({
    mutationFn: async () => {
      const res = await cancelScheduledDowngrade(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to cancel scheduled downgrade');
      }
      return res.data;
    },
    onSuccess: (updatedSub) => {
      queryClient.setQueryData(billingQueryKeys.subscription(teamId), updatedSub);
      setShowCancelDowngradeModal(false);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: billingQueryKeys.subscription(teamId) }),
        queryClient.invalidateQueries({ queryKey: teamQueryKeys.teamDetails(teamId) }),
        refreshUserProfileAndTeams(),
      ]);
      showToast({
        type: 'success',
        message: strings.billing.cancelDowngradeSuccessToast,
      });
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      const res = await cancelSubscription(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.cancelFailed);
      }
      return res.data;
    },
    onSuccess: (updatedSub) => {
      queryClient.setQueryData(billingQueryKeys.subscription(teamId), updatedSub);
      setShowCancelModal(false);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: teamQueryKeys.teamDetails(teamId) }),
        refreshUserProfileAndTeams(),
      ]);
      showToast({
        type: 'info',
        message: strings.billing.cancelScheduledToast,
      });
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const retryPaymentMutation = useMutation({
    mutationFn: async () => {
      const res = await retrySubscriptionPayment(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.retryFailed);
      }
      return res.data;
    },
    onSuccess: async (data) => {
      setActiveCheckoutSession({
        paymentAttemptId: data.paymentAttemptId,
        reference: data.reference,
        teamId,
        ...captureCheckoutSessionIdentity(getSessionIdentity()),
      });

      try {
        if (Platform.OS !== 'web' && typeof WebBrowser.openBrowserAsync === 'function') {
          await WebBrowser.openBrowserAsync(data.checkoutUrl);
        } else {
          await Linking.openURL(data.checkoutUrl);
        }
      } catch {
        // Fallback to system linking
        await Linking.openURL(data.checkoutUrl).catch(() => { });
      }

      navigateTo('checkout_return', { reference: data.reference });
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const resumeMutation = useMutation({
    mutationFn: async () => {
      const res = await resumePendingCheckout(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to resume checkout session');
      }
      return res.data;
    },
    onSuccess: async (data) => {
      setActiveCheckoutSession({
        paymentAttemptId: data.paymentAttemptId,
        reference: data.reference,
        teamId,
        ...captureCheckoutSessionIdentity(getSessionIdentity()),
      });

      try {
        if (Platform.OS !== 'web' && typeof WebBrowser.openBrowserAsync === 'function') {
          await WebBrowser.openBrowserAsync(data.checkoutUrl);
        } else {
          await Linking.openURL(data.checkoutUrl);
        }
      } catch {
        await Linking.openURL(data.checkoutUrl).catch(() => { });
      }

      navigateTo('checkout_return', { reference: data.reference });
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async (paymentAttemptId?: string) => {
      const res = await verifyPayment(teamId, paymentAttemptId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Payment verification failed');
      }
      return res.data;
    },
    onSuccess: async (data) => {
      if (data.status === 'SUCCEEDED' || data.status === 'SUCCESSFUL') {
        resetTeamAccessRefreshTracker(teamId);
        syncActiveTeamAccessState?.(teamId, 'ACTIVE');
        useAppStore.getState().clearDismissedSubscriptionBanner(teamId);
        showToast({
          type: 'success',
          message: strings.billing.verificationSuccessToast,
        });
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: billingQueryKeys.subscription(teamId),
            refetchType: 'all',
          }),
          queryClient.invalidateQueries({
            queryKey: billingQueryKeys.pendingCheckout(teamId),
            refetchType: 'all',
          }),
          queryClient.invalidateQueries({
            queryKey: billingQueryKeys.ledger(teamId),
            refetchType: 'all',
          }),
          queryClient.invalidateQueries({
            queryKey: teamQueryKeys.teamDetails(teamId),
            refetchType: 'all',
          }),
          refreshUserProfileAndTeams(),
        ]);
      } else {
        showToast({
          type: 'info',
          message: data.message || strings.billing.verificationPendingToast,
        });
        await pendingCheckoutQuery.refetch();
      }
    },
    onError: (err) => {
      setActionError(formatBillingApiErrorMessage(err));
    },
  });

  const handleRefresh = useCallback(async () => {
    if (isOffline) return;
    setActionError(null);
    await Promise.all([
      subscriptionQuery.refetch(),
      pendingCheckoutQuery.refetch(),
      ledgerQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: teamQueryKeys.teamDetails(teamId) }),
    ]);
  }, [isOffline, subscriptionQuery, pendingCheckoutQuery, ledgerQuery, queryClient, teamId]);

  const sub = subscriptionQuery.data;
  const { entries: ledgerEntries } = useMemo(
    () => mergeLedgerPages(ledgerQuery.data?.pages),
    [ledgerQuery.data?.pages]
  );

  const pendingCheckoutData = pendingCheckoutQuery.data;
  const hasPendingCheckout = Boolean(pendingCheckoutData?.hasPendingCheckout && pendingCheckoutData.pendingCheckout);
  const pendingCheckout = pendingCheckoutData?.pendingCheckout;

  useEffect(() => {
    if (!hasPendingCheckout) {
      autoVerifiedAttemptIdRef.current = null;
      return;
    }
    if (
      !isFocused ||
      isOffline ||
      !isOwner ||
      !teamId ||
      !pendingCheckout?.paymentAttemptId ||
      pendingCheckout.status !== 'PENDING' ||
      verifyMutation.isPending ||
      resumeMutation.isPending
    ) {
      return;
    }
    if (autoVerifiedAttemptIdRef.current === pendingCheckout.paymentAttemptId) {
      return;
    }
    autoVerifiedAttemptIdRef.current = pendingCheckout.paymentAttemptId;

    let cancelled = false;
    void verifyPayment(teamId, pendingCheckout.paymentAttemptId)
      .then(async (res) => {
        if (cancelled || !res.success || !res.data) return;
        if (res.data.status === 'SUCCEEDED' || res.data.status === 'SUCCESSFUL') {
          resetTeamAccessRefreshTracker(teamId);
          syncActiveTeamAccessState?.(teamId, 'ACTIVE');
          useAppStore.getState().clearDismissedSubscriptionBanner(teamId);
          showToast({
            type: 'success',
            message: strings.billing.verificationSuccessToast,
          });
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.subscription(teamId),
              refetchType: 'all',
            }),
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.pendingCheckout(teamId),
              refetchType: 'all',
            }),
            queryClient.invalidateQueries({
              queryKey: billingQueryKeys.ledger(teamId),
              refetchType: 'all',
            }),
            queryClient.invalidateQueries({
              queryKey: teamQueryKeys.teamDetails(teamId),
              refetchType: 'all',
            }),
            refreshUserProfileAndTeams(),
          ]);
        }
      })
      .catch(() => {
        // Silent background check: keep the pending banner visible so the user can manually verify or resume.
      });

    return () => {
      cancelled = true;
    };
  }, [
    hasPendingCheckout,
    isFocused,
    isOffline,
    isOwner,
    teamId,
    pendingCheckout?.paymentAttemptId,
    pendingCheckout?.status,
    verifyMutation.isPending,
    resumeMutation.isPending,
    syncActiveTeamAccessState,
    showToast,
    queryClient,
    refreshUserProfileAndTeams,
  ]);

  const statusBadge = useMemo(() => {
    return getSubscriptionStatusBadge(sub?.status || 'NO_SUBSCRIPTION');
  }, [sub?.status]);
  const periodEndLabel = formatIsoDate(sub?.currentPeriodEnd, userTimeZone);

  const isGraceActive = sub?.status === 'GRACE' || sub?.status === 'PAST_DUE';
  const isRestricted = sub?.status === 'RESTRICTED';
  const hasNoSubscription = !sub || sub.status === 'NO_SUBSCRIPTION';

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.screenTitle}
        subtitle={activeTeam?.teamName || strings.team.rosterSubtitleFallback}
        onBack={goBack}
        backLabel={strings.settings.screenTitle.toLowerCase()}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={subscriptionQuery.isRefetching || ledgerQuery.isRefetching}
            onRefresh={handleRefresh}
            tintColor={theme.brand.accent}
          />
        }
      >
        {isOffline ? <OfflineBanner /> : null}

        {actionError ? <ErrorBanner message={actionError} onDismiss={() => setActionError(null)} /> : null}

        {/* Status banners */}
        {isGraceActive ? (
          <Banner
            tone="warning"
            icon={AlertTriangle}
            title={strings.billing.gracePeriodTitle}
            message={strings.billing.graceRemaining(formatGraceDaysRemaining(sub?.graceEndsAt || null))}
            actionLabel={strings.billing.retryPaymentAction}
            onAction={() => retryPaymentMutation.mutate()}
            isActionLoading={retryPaymentMutation.isPending}
            isActionDisabled={isOffline}
          />
        ) : null}

        {isRestricted ? (
          <Banner
            tone="error"
            icon={ShieldAlert}
            title={strings.billing.restrictedTitle}
            message={strings.billing.restrictedDesc}
            actionLabel={strings.billing.retryPaymentAction}
            onAction={() => retryPaymentMutation.mutate()}
            isActionLoading={retryPaymentMutation.isPending}
            isActionDisabled={isOffline}
          />
        ) : null}

        {sub?.cancelAtPeriodEnd ? (
          <Banner
            tone="neutral"
            icon={Clock}
            title={strings.billing.cancelAtPeriodEndTitle}
            message={strings.billing.cancelAtPeriodEndUntil(periodEndLabel)}
            isAnnounced={false}
          />
        ) : null}

        {sub?.pendingChange ? (
          <Banner
            tone="info"
            icon={Layers}
            title={strings.billing.pendingChangeTitle}
            message={strings.billing.pendingChangeLine(
              sub.pendingChange.planTier || 'Starter',
              sub.pendingChange.extraSeats ?? 0,
              formatIsoDate(sub.pendingChange.effectiveAt, userTimeZone)
            )}
            actionLabel={strings.billing.cancelDowngradeButtonLabel}
            onAction={() => setShowCancelDowngradeModal(true)}
            isActionLoading={cancelDowngradeMutation.isPending}
            isActionDisabled={isOffline}
          />
        ) : null}

        {hasPendingCheckout && pendingCheckout ? (
          <View style={styles.pendingCheckoutGroup}>
            <Banner
              tone={pendingCheckout.status === 'HELD_FOR_RECONCILIATION' ? 'warning' : 'info'}
              icon={CreditCard}
              title={
                pendingCheckout.status === 'HELD_FOR_RECONCILIATION'
                  ? strings.billing.paymentStatusLabel.HELD_FOR_RECONCILIATION
                  : strings.billing.pendingCheckoutTitle
              }
              message={strings.billing.pendingCheckoutDesc(
                pendingCheckout.targetPlanTier ? strings.billing.planName(pendingCheckout.targetPlanTier) : 'selected',
                formatCentsToUsd(pendingCheckout.amountCents)
              )}
              actionLabel={pendingCheckout.checkoutUrl ? strings.billing.resumePaymentAction : strings.billing.verifyStatusAction}
              onAction={() => {
                if (pendingCheckout.checkoutUrl) {
                  resumeMutation.mutate();
                } else {
                  verifyMutation.mutate(pendingCheckout.paymentAttemptId);
                }
              }}
              isActionLoading={resumeMutation.isPending || verifyMutation.isPending}
              isActionDisabled={isOffline || resumeMutation.isPending || verifyMutation.isPending}
            />
            {pendingCheckout.checkoutUrl ? (
              <Button
                label={strings.billing.verifyStatusAction}
                variant="secondary"
                size="sm"
                isLoading={verifyMutation.isPending}
                isDisabled={isOffline || resumeMutation.isPending || verifyMutation.isPending}
                onPress={() => verifyMutation.mutate(pendingCheckout.paymentAttemptId)}
                accessibilityLabel={strings.billing.verifyStatusAction}
                style={styles.fullWidthButton}
              />
            ) : null}
          </View>
        ) : null}

        {/* Current subscription */}
        <Card variant="mint" style={styles.hero}>
          <View style={styles.heroTop}>
            <Text style={[styles.heroLabel, { color: theme.brand.subtleText }]}>{strings.billing.currentPlanSection}</Text>
            <StatusBadge label={statusBadge.label} variant={statusBadge.variant} size="md" />
          </View>

          {subscriptionQuery.isLoading ? (
            <ListSkeleton count={2} variant="activity" />
          ) : hasNoSubscription ? (
            <View style={styles.heroBlock}>
              <Text style={[styles.planName, { color: theme.text.primary }]}>{strings.billing.noActivePlan}</Text>
              <Text style={[styles.heroBody, { color: theme.brand.subtleText }]}>{strings.billing.noActivePlanDesc}</Text>
              <Button
                accessibilityLabel={strings.billing.viewPlansAction}
                label={strings.billing.viewPlansAction}
                variant="primary"
                size="lg"
                isDisabled={isOffline}
                leftIcon={<CreditCard size={18} color={theme.action.primaryText} strokeWidth={2} />}
                onPress={() => navigateTo('plan_picker')}
              />
            </View>
          ) : (
            <>
              <View style={styles.heroBlock}>
                <Text style={[styles.planName, { color: theme.text.primary }]}>
                  {sub?.planTier ? strings.billing.planName(sub.planTier) : strings.billing.noActivePlan}
                </Text>
                <Text style={[styles.heroBody, styles.tabularNums, { color: theme.brand.subtleText }]}>
                  {strings.billing.seatSummary(sub?.seatLimit ?? 0, sub?.extraSeats ?? 0)}
                </Text>
              </View>
              <View style={[styles.datesBox, { backgroundColor: theme.surface.card }]}>
                <View style={styles.dateCol}>
                  <Text style={[styles.dateLabel, { color: theme.text.muted }]}>{strings.billing.periodStarted}</Text>
                  <Text style={[styles.dateValue, styles.tabularNums, { color: theme.text.primary }]}>
                    {formatIsoDate(sub?.currentPeriodStart, userTimeZone)}
                  </Text>
                </View>
                <View style={styles.dateCol}>
                  <Text style={[styles.dateLabel, { color: theme.text.muted }]}>
                    {sub?.cancelAtPeriodEnd ? strings.billing.periodEnds : strings.billing.nextBillingDate}
                  </Text>
                  <Text style={[styles.dateValue, styles.tabularNums, { color: theme.text.primary }]}>{periodEndLabel}</Text>
                </View>
                {sub && sub.creditBalanceCents > 0 ? (
                  <View style={styles.dateCol}>
                    <Text style={[styles.dateLabel, { color: theme.text.muted }]}>{strings.billing.creditBalanceTitle}</Text>
                    <Text style={[styles.dateValue, styles.tabularNums, { color: theme.semantic.success.text }]}>
                      {formatCentsToUsd(sub.creditBalanceCents)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </>
          )}
        </Card>

        {!subscriptionQuery.isLoading && !hasNoSubscription ? (
          <>
            <SeatUsageIndicator
              tone="card"
              summary="inUse"
              planTier={sub?.planTier ?? null}
              seatsUsed={sub?.seatsUsed ?? 0}
              seatLimit={sub?.seatLimit ?? 0}
              activeSeats={sub?.activeSeats}
              pendingInvites={sub?.pendingInvites}
              availableSeats={sub?.availableSeats}
              showBreakdown={true}
            />
            <Button
              accessibilityLabel={strings.billing.changePlanAction}
              label={strings.billing.changePlanAction}
              variant="primary"
              size="lg"
              isDisabled={isOffline}
              rightIcon={<ArrowRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
              onPress={() => navigateTo('plan_picker')}
            />
          </>
        ) : null}

        {/* Billing ledger */}
        {ledgerQuery.isLoading ? (
          <ListSkeleton count={3} variant="shift" />
        ) : ledgerQuery.isError && ledgerEntries.length === 0 ? (
          <ErrorBanner
            message={formatBillingApiErrorMessage(ledgerQuery.error)}
            actionLabel={strings.billing.retryLedgerLoadMoreAction}
            onAction={() => {
              void ledgerQuery.refetch();
            }}
          />
        ) : ledgerEntries.length === 0 ? (
          <EmptyState
            iconComponent={Receipt}
            tone="green"
            title={strings.billing.ledgerSection}
            message={strings.billing.noLedgerEntries}
          />
        ) : (
          <>
            <ListGroup label={strings.billing.ledgerSection}>
              {ledgerEntries.map((entry) => {
                const kindBadge = getLedgerKindBadge(entry.kind);
                const isDebit = entry.kind === 'CHARGE';
                const amount = `${isDebit ? '' : '+'}${formatCentsToUsd(entry.amountCents)}`;
                const date = formatIsoDate(entry.createdAt, userTimeZone);
                const detail = [
                  date,
                  strings.billing.ledgerMeta(entry.seq, entry.planTier, entry.extraSeats),
                  entry.creditDeltaCents ? strings.billing.ledgerCreditDelta(formatCentsToUsd(entry.creditDeltaCents)) : null,
                  entry.reversesEntryId ? strings.billing.ledgerReversal : null,
                ]
                  .filter(Boolean)
                  .join(', ');
                return (
                  <ListRow
                    key={entry.id}
                    title={amount}
                    titleColor={isDebit ? theme.text.primary : theme.semantic.success.text}
                    subtitle={detail}
                    leading={<IconTile icon={Receipt} accent="green" />}
                    accessory={<StatusBadge label={kindBadge.label} variant={kindBadge.variant} />}
                    accessibilityLabel={strings.billing.ledgerEntryA11y(kindBadge.label, amount, detail)}
                  />
                );
              })}
            </ListGroup>

            {ledgerQuery.isFetchNextPageError ? (
              <ErrorBanner
                message={strings.billing.ledgerLoadMoreFailed}
                actionLabel={strings.billing.retryLedgerLoadMoreAction}
                onAction={() => {
                  void ledgerQuery.fetchNextPage();
                }}
              />
            ) : null}

            {ledgerQuery.hasNextPage ? (
              <Button
                accessibilityLabel={strings.billing.loadMoreLedgerAction}
                label={
                  ledgerQuery.isFetchingNextPage
                    ? strings.billing.loadingMoreLedger
                    : strings.billing.loadMoreLedgerAction
                }
                variant="secondary"
                size="md"
                isLoading={ledgerQuery.isFetchingNextPage}
                isDisabled={isOffline || ledgerQuery.isFetchingNextPage}
                onPress={() => {
                  void ledgerQuery.fetchNextPage();
                }}
              />
            ) : null}
          </>
        )}

        {sub?.status === 'ACTIVE' && !sub?.cancelAtPeriodEnd ? (
          <Button
            accessibilityLabel={strings.billing.cancelSubscriptionAction}
            label={strings.billing.cancelSubscriptionAction}
            variant="dangerOutline"
            size="lg"
            isDisabled={isOffline || cancelMutation.isPending}
            isLoading={cancelMutation.isPending}
            leftIcon={<XCircle size={18} color={theme.semantic.error.text} strokeWidth={2} />}
            onPress={() => setShowCancelModal(true)}
            style={styles.cancelButton}
          />
        ) : null}
      </ScrollView>

      <ConfirmModal
        visible={showCancelModal}
        title={strings.billing.cancelModalTitle}
        message={
          sub?.currentPeriodEnd
            ? strings.billing.cancelModalMessageUntil(periodEndLabel)
            : strings.billing.cancelModalMessage
        }
        confirmLabel={strings.billing.cancelPlanAction}
        cancelLabel={strings.billing.keepPlanAction}
        variant="destructive"
        icon={XCircle}
        isLoading={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        onCancel={() => setShowCancelModal(false)}
      />

      <ConfirmModal
        visible={showCancelDowngradeModal}
        title={strings.billing.cancelDowngradeConfirmTitle}
        message={strings.billing.cancelDowngradeConfirmMessage}
        confirmLabel={strings.billing.cancelDowngradeButtonLabel}
        cancelLabel={strings.billing.cancelDowngradeAction}
        variant="default"
        isLoading={cancelDowngradeMutation.isPending}
        onConfirm={() => cancelDowngradeMutation.mutate()}
        onCancel={() => setShowCancelDowngradeModal(false)}
      />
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
  hero: {
    padding: 18,
    gap: 14,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  heroLabel: {
    ...typography.label,
  },
  heroBlock: {
    gap: spacing[2],
  },
  planName: {
    ...typography.title1,
    fontSize: 24,
    lineHeight: 30,
  },
  heroBody: {
    ...typography.bodySm,
  },
  datesBox: {
    borderRadius: radii.field,
    paddingVertical: 10,
    paddingHorizontal: spacing[3],
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[3],
  },
  dateCol: {
    flexGrow: 1,
    flexBasis: '40%',
    gap: 2,
  },
  dateLabel: {
    ...typography.badge,
    fontFamily: typography.meta.fontFamily,
    fontWeight: '400',
    letterSpacing: 0,
  },
  dateValue: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  pendingCheckoutGroup: {
    gap: spacing[2],
  },
  fullWidthButton: {
    width: '100%',
  },
  cancelButton: {
    marginTop: spacing[2],
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
