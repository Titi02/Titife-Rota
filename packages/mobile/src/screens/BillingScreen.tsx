/**
 * Rota Mobile, BillingScreen (redesign: design-reference Billing)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 12.2
 *
 * Status banners (grace with Retry payment, restricted, scheduled cancellation, scheduled plan
 * change), the mint current-subscription card, seat usage, "Change plan or seats", the billing
 * ledger, and Cancel subscription with a confirm sheet. Queries, mutations, checkout hand-off and
 * the Owner-only guard are unchanged. Money stays in integer cents and is formatted for display only.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { AlertTriangle, ArrowRight, Clock, CreditCard, Layers, Receipt, ShieldAlert, XCircle } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { layout, radii, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { isOwnerRole } from '../utils/roles';

import {
  billingQueryKeys,
  fetchTeamSubscription,
  fetchBillingLedger,
  cancelSubscription,
  retrySubscriptionPayment,
  formatCentsToUsd,
  formatBillingApiErrorMessage,
  setActiveCheckoutSession,
  LedgerKind,
} from '../services/billingApi';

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
    return new Intl.DateTimeFormat('en-GB', {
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
  const { activeTeam, userTimeZone, navigateTo, goBack } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId || '';
  const isOwner = isOwnerRole(activeTeam?.role);

  // ── Modals & Actions State ──
  const [showCancelModal, setShowCancelModal] = useState(false);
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

  const ledgerQuery = useQuery({
    queryKey: billingQueryKeys.ledger(teamId),
    queryFn: async () => {
      const res = await fetchBillingLedger(teamId, { limit: 50 });
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.ledgerLoadFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  // ── Mutations ──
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
      });

      try {
        if (Platform.OS !== 'web' && typeof WebBrowser.openBrowserAsync === 'function') {
          await WebBrowser.openBrowserAsync(data.checkoutUrl);
        } else {
          await Linking.openURL(data.checkoutUrl);
        }
      } catch {
        // Fallback to system linking
        await Linking.openURL(data.checkoutUrl).catch(() => {});
      }

      navigateTo('checkout_return', { reference: data.reference });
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
      ledgerQuery.refetch(),
    ]);
  }, [isOffline, subscriptionQuery, ledgerQuery]);

  const sub = subscriptionQuery.data;
  const ledgerEntries = ledgerQuery.data?.entries || [];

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
          />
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
                  <Text style={[styles.dateLabel, { color: theme.text.muted }]}>
                    {sub?.cancelAtPeriodEnd ? strings.billing.periodEnds : strings.billing.nextBillingDate}
                  </Text>
                  <Text style={[styles.dateValue, styles.tabularNums, { color: theme.text.primary }]}>{periodEndLabel}</Text>
                </View>
                <View style={styles.dateCol}>
                  <Text style={[styles.dateLabel, { color: theme.text.muted }]}>{strings.billing.periodStarted}</Text>
                  <Text style={[styles.dateValue, styles.tabularNums, { color: theme.text.primary }]}>
                    {formatIsoDate(sub?.currentPeriodStart, userTimeZone)}
                  </Text>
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
              seatsUsed={sub?.seatsUsed ?? 0}
              seatLimit={sub?.seatLimit ?? 5}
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
        ) : ledgerEntries.length === 0 ? (
          <EmptyState
            iconComponent={Receipt}
            tone="green"
            title={strings.billing.ledgerSection}
            message={strings.billing.noLedgerEntries}
          />
        ) : (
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
  cancelButton: {
    marginTop: spacing[2],
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
