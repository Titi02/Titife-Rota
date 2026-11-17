/**
 * Rota Mobile — BillingScreen (Phase P9)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import {
  CreditCard,
  AlertTriangle,
  Clock,
  ShieldAlert,
  ArrowRight,
  RotateCw,
  XCircle,
  Receipt,
  CheckCircle2,
  Calendar,
  Layers,
} from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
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
  SubscriptionDto,
  LedgerEntryDto,
  LedgerKind,
} from '../services/billingApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge, BadgeVariant } from '../components/ui/StatusBadge';
import { SeatUsageIndicator } from '../components/ui/SeatUsageIndicator';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { EmptyState } from '../components/ui/EmptyState';

function getSubscriptionStatusBadge(status: string): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'ACTIVE':
      return { label: 'Active', variant: 'success' };
    case 'GRACE':
    case 'PAST_DUE':
      return { label: 'Grace Period', variant: 'warning' };
    case 'RESTRICTED':
      return { label: 'Restricted', variant: 'error' };
    case 'CANCELED':
      return { label: 'Canceled', variant: 'neutral' };
    case 'NO_SUBSCRIPTION':
    default:
      return { label: 'Unsubscribed', variant: 'neutral' };
  }
}

function getLedgerKindBadge(kind: LedgerKind): {
  label: string;
  variant: BadgeVariant;
} {
  switch (kind) {
    case 'PAYMENT':
      return { label: 'Payment', variant: 'success' };
    case 'CHARGE':
      return { label: 'Charge', variant: 'brand' };
    case 'CREDIT':
      return { label: 'Credit', variant: 'neutral' };
    case 'REFUND':
      return { label: 'Refund', variant: 'warning' };
    case 'DISPUTE':
      return { label: 'Dispute', variant: 'error' };
    default:
      return { label: kind, variant: 'neutral' };
  }
}

function formatIsoDate(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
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
        throw new Error(res.error?.message || 'Unable to load subscription details.');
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
        throw new Error(res.error?.message || 'Unable to load billing ledger history.');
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
        throw new Error(res.error?.message || 'Unable to cancel subscription.');
      }
      return res.data;
    },
    onSuccess: (updatedSub) => {
      queryClient.setQueryData(billingQueryKeys.subscription(teamId), updatedSub);
      setShowCancelModal(false);
      showToast({
        type: 'info',
        message: 'Subscription will cancel at the end of the current billing cycle.',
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
        throw new Error(res.error?.message || 'Unable to initiate payment retry.');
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

  const isGraceActive = sub?.status === 'GRACE' || sub?.status === 'PAST_DUE';
  const isRestricted = sub?.status === 'RESTRICTED';
  const hasNoSubscription = !sub || sub.status === 'NO_SUBSCRIPTION';

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.screenTitle}
        subtitle={activeTeam?.teamName || 'Workspace'}
        onBack={goBack}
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
        {isOffline && <OfflineBanner style={styles.bannerSpacing} />}

        {Boolean(actionError) && (
          <ErrorBanner
            message={actionError!}
            onDismiss={() => setActionError(null)}
            style={styles.bannerSpacing}
          />
        )}

        {/* ── Status Alerts (Grace / Restricted / Cancellation Notices) ── */}
        {isGraceActive && (
          <Card
            variant="outlined"
            style={{
              ...styles.alertCard,
              backgroundColor: theme.semantic.warning.bg,
              borderColor: theme.semantic.warning.border,
            }}
          >
            <View style={styles.alertHeaderRow}>
              <AlertTriangle
                size={20}
                color={theme.semantic.warning.text}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.alertTitle,
                  { color: theme.semantic.warning.text },
                ]}
              >
                {strings.billing.gracePeriodTitle}
              </Text>
            </View>
            <Text
              style={[
                styles.alertBody,
                { color: theme.semantic.warning.text },
              ]}
            >
              Renewal payment failed.{' '}
              <Text style={{ fontWeight: '700' }}>
                {formatGraceDaysRemaining(sub?.graceEndsAt || null)} remaining
              </Text>{' '}
              before team scheduling and shift modifications are restricted.
            </Text>
            <Button
              accessibilityLabel={strings.billing.retryPaymentAction}
              label={strings.billing.retryPaymentAction}
              variant="primary"
              size="sm"
              isLoading={retryPaymentMutation.isPending}
              isDisabled={isOffline}
              leftIcon={<RotateCw size={15} color={theme.action.primaryText} strokeWidth={2} />}
              onPress={() => retryPaymentMutation.mutate()}
              style={styles.alertButton}
            />
          </Card>
        )}

        {isRestricted && (
          <Card
            variant="outlined"
            style={{
              ...styles.alertCard,
              backgroundColor: theme.semantic.error.bg,
              borderColor: theme.semantic.error.border,
            }}
          >
            <View style={styles.alertHeaderRow}>
              <ShieldAlert
                size={20}
                color={theme.semantic.error.text}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.alertTitle,
                  { color: theme.semantic.error.text },
                ]}
              >
                {strings.billing.restrictedTitle}
              </Text>
            </View>
            <Text
              style={[
                styles.alertBody,
                { color: theme.semantic.error.text },
              ]}
            >
              {strings.billing.restrictedDesc}
            </Text>
            <View style={styles.actionRowInline}>
              <Button
                accessibilityLabel={strings.billing.retryPaymentAction}
                label={strings.billing.retryPaymentAction}
                variant="primary"
                size="sm"
                isLoading={retryPaymentMutation.isPending}
                isDisabled={isOffline}
                leftIcon={<RotateCw size={15} color={theme.action.primaryText} strokeWidth={2} />}
                onPress={() => retryPaymentMutation.mutate()}
              />
              <Button
                accessibilityLabel={strings.billing.changePlanAction}
                label={strings.billing.changePlanAction}
                variant="outline"
                size="sm"
                isDisabled={isOffline}
                onPress={() => navigateTo('plan_picker')}
              />
            </View>
          </Card>
        )}

        {sub?.cancelAtPeriodEnd && (
          <Card
            variant="outlined"
            style={{
              ...styles.alertCard,
              backgroundColor: theme.semantic.neutral.bg,
              borderColor: theme.semantic.neutral.border,
            }}
          >
            <View style={styles.alertHeaderRow}>
              <Clock
                size={18}
                color={theme.semantic.neutral.text}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.alertTitle,
                  { color: theme.semantic.neutral.text },
                ]}
              >
                {strings.billing.cancelAtPeriodEndTitle}
              </Text>
            </View>
            <Text
              style={[
                styles.alertBody,
                { color: theme.semantic.neutral.text },
              ]}
            >
              Access remains active until{' '}
              <Text style={{ fontWeight: '600' }}>
                {formatIsoDate(sub.currentPeriodEnd, userTimeZone)}
              </Text>
              . No further renewal charges will occur.
            </Text>
          </Card>
        )}

        {Boolean(sub?.pendingChange) && (
          <Card
            variant="outlined"
            style={{
              ...styles.alertCard,
              backgroundColor: theme.semantic.brand.bg,
              borderColor: theme.semantic.brand.border,
            }}
          >
            <View style={styles.alertHeaderRow}>
              <Layers
                size={18}
                color={theme.brand.accent}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.alertTitle,
                  { color: theme.brand.accent },
                ]}
              >
                {strings.billing.pendingChangeTitle}
              </Text>
            </View>
            <Text
              style={[
                styles.alertBody,
                { color: theme.brand.accent },
              ]}
            >
              Downgrade to {sub?.pendingChange?.planTier || 'Starter'} plan (
              {sub?.pendingChange?.extraSeats ?? 0} extra seats) will take effect on{' '}
              {formatIsoDate(sub?.pendingChange?.effectiveAt, userTimeZone)}.
            </Text>
          </Card>
        )}

        {/* ── Main Plan & Seats Overview Card ── */}
        <Card variant="elevated" style={styles.sectionCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.planTitleCol}>
              <Text style={[styles.cardSubTitle, { color: theme.text.secondary }]}>
                {strings.billing.currentPlanSection}
              </Text>
              <Text style={[styles.planNameText, { color: theme.text.primary }]}>
                {sub?.planTier ? `${sub.planTier} Plan` : strings.billing.noActivePlan}
              </Text>
            </View>
            <StatusBadge
              label={statusBadge.label}
              variant={statusBadge.variant}
              size="md"
            />
          </View>

          {subscriptionQuery.isLoading ? (
            <ListSkeleton count={2} variant="activity" />
          ) : hasNoSubscription ? (
            <View style={styles.noSubWrap}>
              <Text style={[styles.noSubText, { color: theme.text.secondary }]}>
                {strings.billing.noActivePlanDesc}
              </Text>
              <Button
                accessibilityLabel={strings.billing.viewPlansAction}
                label={strings.billing.viewPlansAction}
                variant="primary"
                size="md"
                isDisabled={isOffline}
                leftIcon={<CreditCard size={18} color={theme.action.primaryText} strokeWidth={2} />}
                onPress={() => navigateTo('plan_picker')}
              />
            </View>
          ) : (
            <>
              {/* Seat Utilization Bar */}
              <View style={styles.seatIndicatorWrap}>
                <SeatUsageIndicator
                  seatsUsed={sub?.seatsUsed ?? 0}
                  seatLimit={sub?.seatLimit ?? 5}
                  planTier={sub?.planTier}
                  showBreakdown={true}
                />
              </View>

              {/* Billing Cycle Details */}
              <View style={styles.cycleDetailsWrap}>
                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: theme.text.muted }]}>
                    {sub?.cancelAtPeriodEnd
                      ? strings.billing.periodEnds
                      : strings.billing.nextBillingDate}
                  </Text>
                  <Text
                    style={[
                      styles.detailValue,
                      styles.tabularNums,
                      { color: theme.text.primary },
                    ]}
                  >
                    {formatIsoDate(sub?.currentPeriodEnd, userTimeZone)}
                  </Text>
                </View>

                {Boolean(sub?.creditBalanceCents && sub.creditBalanceCents > 0) && (
                  <View style={styles.detailRow}>
                    <Text style={[styles.detailLabel, { color: theme.text.muted }]}>
                      {strings.billing.creditBalanceTitle}
                    </Text>
                    <Text
                      style={[
                        styles.detailValue,
                        styles.tabularNums,
                        { color: theme.semantic.success.text, fontWeight: '700' },
                      ]}
                    >
                      {formatCentsToUsd(sub.creditBalanceCents)}
                    </Text>
                  </View>
                )}
              </View>

              {/* Action Buttons */}
              <View style={styles.actionsContainer}>
                <Button
                  accessibilityLabel={strings.billing.changePlanAction}
                  label={strings.billing.changePlanAction}
                  variant="primary"
                  size="md"
                  isDisabled={isOffline}
                  leftIcon={<Layers size={18} color={theme.action.primaryText} strokeWidth={2} />}
                  onPress={() => navigateTo('plan_picker')}
                  style={styles.actionButton}
                />

                {sub?.status === 'ACTIVE' && !sub?.cancelAtPeriodEnd && (
                  <Button
                    accessibilityLabel={strings.billing.cancelSubscriptionAction}
                    label={strings.billing.cancelSubscriptionAction}
                    variant="destructive"
                    size="md"
                    isDisabled={isOffline || cancelMutation.isPending}
                    isLoading={cancelMutation.isPending}
                    leftIcon={<XCircle size={18} color={theme.action.destructiveText} strokeWidth={2} />}
                    onPress={() => setShowCancelModal(true)}
                    style={styles.actionButton}
                  />
                )}
              </View>
            </>
          )}
        </Card>

        {/* ── Immutable Billing Ledger Section ── */}
        <Card variant="elevated" style={styles.sectionCard}>
          <View style={styles.ledgerHeaderRow}>
            <View style={styles.ledgerTitleWrap}>
              <Receipt size={18} color={theme.brand.accent} strokeWidth={2} />
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                {strings.billing.ledgerSection}
              </Text>
            </View>
            <Text style={[styles.ledgerSubText, { color: theme.text.muted }]}>
              {strings.billing.ledgerSubtitle}
            </Text>
          </View>

          {ledgerQuery.isLoading ? (
            <ListSkeleton count={3} variant="shift" />
          ) : ledgerEntries.length === 0 ? (
            <EmptyState
              icon={<Receipt size={24} color={theme.text.muted} strokeWidth={2} />}
              title={strings.billing.ledgerSection}
              message={strings.billing.noLedgerEntries}
            />
          ) : (
            <View style={styles.ledgerList}>
              {ledgerEntries.map((entry) => {
                const kindBadge = getLedgerKindBadge(entry.kind);
                const isDebit = entry.kind === 'CHARGE';
                return (
                  <View
                    key={entry.id}
                    style={[
                      styles.ledgerItem,
                      { borderBottomColor: theme.border.subtle },
                    ]}
                  >
                    <View style={styles.ledgerItemTopRow}>
                      <View style={styles.ledgerMetaCol}>
                        <StatusBadge
                          label={kindBadge.label}
                          variant={kindBadge.variant}
                          size="sm"
                        />
                        <Text
                          style={[
                            styles.ledgerDateText,
                            styles.tabularNums,
                            { color: theme.text.secondary },
                          ]}
                        >
                          {formatIsoDate(entry.createdAt, userTimeZone)}
                        </Text>
                      </View>

                      <Text
                        style={[
                          styles.ledgerAmountText,
                          styles.tabularNums,
                          {
                            color: isDebit
                              ? theme.text.primary
                              : theme.semantic.success.text,
                          },
                        ]}
                      >
                        {isDebit ? '' : '+'}
                        {formatCentsToUsd(entry.amountCents)}
                      </Text>
                    </View>

                    {Boolean(entry.creditDeltaCents && entry.creditDeltaCents !== 0) && (
                      <View style={styles.ledgerCreditRow}>
                        <Text style={[styles.ledgerSeqText, { color: theme.text.muted }]}>
                          Credit delta:{' '}
                          <Text
                            style={[
                              styles.tabularNums,
                              {
                                color:
                                  entry.creditDeltaCents > 0
                                    ? theme.semantic.success.text
                                    : theme.semantic.error.text,
                              },
                            ]}
                          >
                            {formatCentsToUsd(entry.creditDeltaCents)}
                          </Text>
                        </Text>
                      </View>
                    )}

                    <View style={styles.ledgerItemBottomRow}>
                      <Text
                        style={[
                          styles.ledgerSeqText,
                          styles.tabularNums,
                          { color: theme.text.muted },
                        ]}
                      >
                        Seq #{entry.seq}
                        {entry.planTier ? ` · ${entry.planTier}` : ''}
                        {entry.extraSeats ? ` (+${entry.extraSeats} seats)` : ''}
                      </Text>
                      {entry.reversesEntryId && (
                        <Text style={[styles.reversalText, { color: theme.semantic.warning.text }]}>
                          Reversal
                        </Text>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </Card>

        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* ── Cancellation Confirmation Dialog ── */}
      <ConfirmModal
        visible={showCancelModal}
        title={strings.billing.cancelModalTitle}
        message={strings.billing.cancelModalMessage}
        confirmLabel={strings.billing.confirmCancelAction}
        variant="destructive"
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
  alertCard: {
    padding: spacing[4],
    borderRadius: radii.md,
    marginBottom: spacing[4],
  },
  alertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[2],
  },
  alertTitle: {
    ...typography.headline,
    fontWeight: '700',
  },
  alertBody: {
    ...typography.body,
    marginBottom: spacing[3],
    lineHeight: 20,
  },
  alertButton: {
    alignSelf: 'flex-start',
  },
  actionRowInline: {
    flexDirection: 'row',
    gap: spacing[2],
    flexWrap: 'wrap',
  },
  sectionCard: {
    padding: spacing[4],
    borderRadius: radii.lg,
    marginBottom: spacing[4],
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing[3],
  },
  planTitleCol: {
    flex: 1,
  },
  cardSubTitle: {
    ...typography.meta,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: spacing[1],
  },
  planNameText: {
    ...typography.title1,
    fontSize: 22,
    fontWeight: '700',
  },
  noSubWrap: {
    marginTop: spacing[2],
    gap: spacing[3],
  },
  noSubText: {
    ...typography.body,
    lineHeight: 20,
  },
  seatIndicatorWrap: {
    marginVertical: spacing[2],
  },
  cycleDetailsWrap: {
    marginTop: spacing[3],
    paddingTop: spacing[3],
    borderTopWidth: 1,
    borderTopColor: 'rgba(100, 116, 139, 0.15)',
    gap: spacing[2],
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    ...typography.meta,
  },
  detailValue: {
    ...typography.body,
    fontWeight: '600',
  },
  actionsContainer: {
    marginTop: spacing[4],
    gap: spacing[2],
  },
  actionButton: {
    width: '100%',
  },
  ledgerHeaderRow: {
    marginBottom: spacing[3],
  },
  ledgerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[1],
  },
  sectionTitle: {
    ...typography.headline,
    fontWeight: '700',
  },
  ledgerSubText: {
    ...typography.caption,
  },
  ledgerList: {
    marginTop: spacing[1],
  },
  ledgerItem: {
    paddingVertical: spacing[3],
    borderBottomWidth: 1,
    gap: spacing[1],
  },
  ledgerItemTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ledgerMetaCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  ledgerDateText: {
    ...typography.meta,
  },
  ledgerAmountText: {
    ...typography.body,
    fontWeight: '700',
    fontSize: 16,
  },
  ledgerCreditRow: {
    marginTop: 2,
  },
  ledgerItemBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  ledgerSeqText: {
    ...typography.caption,
    fontSize: 12,
  },
  reversalText: {
    ...typography.caption,
    fontWeight: '600',
    fontSize: 12,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
  bottomSpacer: {
    height: spacing[6],
  },
});
