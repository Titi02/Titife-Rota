/**
 * Rota Mobile — SwapDetailScreen (Stage S2 & S3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-082 & Section 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md & .agents/skills/rota-screen-design/SKILL.md
 */

import React, { useCallback, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Clock,
  Info,
  XCircle,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  SwapRequest,
  applyOptimisticSwapMutationToCache,
  canUserCancelSwap,
  canUserDecideSwap,
  canUserRespondToSwap,
  cancelSwap,
  decideSwap,
  fetchSwapDetail,
  formatSwapApiErrorMessage,
  invalidateSwapRelatedQueries,
  isSwapTerminalStatus,
  respondToSwap,
  rollbackSwapCacheSnapshot,
} from '../services/swapApi';
import { calculateShiftDuration, formatShiftTimes } from '../utils/dateUtils';
import { formatRoleLabel, isManagerOrOwnerRole, isOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, radii, spacing } from '../theme/spacing';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { BadgeVariant, StatusBadge } from '../components/ui/StatusBadge';
import { TextField } from '../components/ui/TextField';

type DetailActionKind = 'ACCEPT' | 'DECLINE' | 'CANCEL' | 'APPROVE' | 'REJECT';

const MAX_REASON_LENGTH = 500;

function getStatusDisplay(status: SwapRequest['status']): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'PENDING_COLLEAGUE':
      return { label: strings.swaps.pendingColleague, variant: 'warning' };
    case 'PENDING_MANAGER':
      return { label: strings.swaps.pendingManager, variant: 'info' };
    case 'APPROVED':
      return { label: strings.swaps.approved, variant: 'success' };
    case 'REJECTED':
      return { label: strings.swaps.rejected, variant: 'error' };
    case 'DECLINED':
      return { label: strings.swaps.declined, variant: 'error' };
    case 'EXPIRED':
      return { label: strings.swaps.expired, variant: 'neutral' };
    case 'CANCELLED':
    default:
      return { label: strings.swaps.cancelled, variant: 'neutral' };
  }
}

function formatDateTime(iso: string | null, timeZone?: string): string {
  if (!iso) return '--';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '--';
  try {
    return parsed.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    });
  } catch {
    return parsed.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
}

function getConfirmCopy(action: DetailActionKind | null): {
  title: string;
  message: string;
  confirmLabel: string;
  variant: 'default' | 'destructive';
} {
  switch (action) {
    case 'ACCEPT':
      return {
        title: strings.swaps.acceptConfirmTitle,
        message: strings.swaps.acceptConfirmMessage,
        confirmLabel: strings.swaps.accept,
        variant: 'default',
      };
    case 'DECLINE':
      return {
        title: strings.swaps.declineConfirmTitle,
        message: strings.swaps.declineConfirmMessage,
        confirmLabel: strings.swaps.decline,
        variant: 'destructive',
      };
    case 'CANCEL':
      return {
        title: strings.swaps.cancelConfirmTitle,
        message: strings.swaps.cancelConfirmMessage,
        confirmLabel: strings.swaps.cancelRequest,
        variant: 'destructive',
      };
    case 'APPROVE':
      return {
        title: strings.swaps.approveConfirmTitle,
        message: strings.swaps.approveConfirmMessage,
        confirmLabel: strings.swaps.approve,
        variant: 'default',
      };
    case 'REJECT':
    default:
      return {
        title: strings.swaps.rejectConfirmTitle,
        message: strings.swaps.rejectConfirmMessage,
        confirmLabel: strings.swaps.reject,
        variant: 'destructive',
      };
  }
}

export interface SwapDetailScreenProps {
  route?: {
    params?: {
      swapId?: string;
    };
  };
}

export const SwapDetailScreen: React.FC<SwapDetailScreenProps> = ({ route }) => {
  const {
    activeTeam,
    user,
    userTimeZone,
    selectedSwap,
    routeTokens,
    goBack,
    canGoBack,
    navigateTo,
    switchTab,
    navigateToSchedule,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const targetSwapId =
    route?.params?.swapId ?? routeTokens.swapId ?? selectedSwap?.id ?? null;
  const isOwner = isOwnerRole(activeTeam?.role);
  const effectiveAccessState = activeTeam?.accessState ?? 'UNKNOWN';
  const isRestricted = isTeamWriteRestricted(effectiveAccessState);

  const [decisionReason, setDecisionReason] = useState<string>('');
  const [confirmAction, setConfirmAction] = useState<DetailActionKind | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const handleBack = useCallback(() => {
    if (canGoBack) {
      goBack();
    } else {
      switchTab('swaps');
    }
  }, [canGoBack, goBack, switchTab]);

  const initialSwap =
    selectedSwap && selectedSwap.id === targetSwapId && selectedSwap.teamId === teamId
      ? selectedSwap
      : undefined;

  const detailQuery = useQuery({
    queryKey: queryKeys.swapDetail(teamId, targetSwapId ?? ''),
    queryFn: async () => {
      if (!teamId || !targetSwapId) {
        throw new Error('Swap request identifier is unavailable.');
      }
      const res = await fetchSwapDetail(teamId, targetSwapId);
      if (!res.success || !res.data) {
        throw res.error ?? new Error('Swap request not found.');
      }
      return res.data;
    },
    initialData: initialSwap,
    enabled: Boolean(teamId && targetSwapId),
  });

  const liveSwap = detailQuery.data ?? initialSwap ?? null;

  const handleManualRefresh = useCallback(async () => {
    if (isOffline || !targetSwapId) return;
    setIsRefreshing(true);
    try {
      await detailQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  }, [detailQuery, isOffline, targetSwapId]);

  const mutation = useMutation({
    mutationFn: async (vars: {
      swap: SwapRequest;
      kind: DetailActionKind;
      reason: string | null;
    }) => {
      const { swap, kind, reason } = vars;
      const res =
        kind === 'ACCEPT' || kind === 'DECLINE'
          ? await respondToSwap(teamId, swap.id, kind)
          : kind === 'CANCEL'
          ? await cancelSwap(teamId, swap.id)
          : await decideSwap(teamId, swap.id, {
              decision: kind,
              reason,
            });

      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to complete swap action.');
      }
      return { swap: res.data, kind };
    },
    onMutate: async (vars) => {
      setActionError('');
      await queryClient.cancelQueries({
        queryKey: queryKeys.swapDetail(teamId, vars.swap.id),
      });
      await queryClient.cancelQueries({
        queryKey: queryKeys.swapsAll(teamId),
      });

      const nextStatus =
        vars.kind === 'ACCEPT'
          ? 'PENDING_MANAGER'
          : vars.kind === 'DECLINE'
          ? 'DECLINED'
          : vars.kind === 'CANCEL'
          ? 'CANCELLED'
          : vars.kind === 'APPROVE'
          ? 'APPROVED'
          : 'REJECTED';

      const snapshot = applyOptimisticSwapMutationToCache(
        queryClient,
        vars.swap,
        nextStatus,
        {
          ...(vars.kind === 'APPROVE' || vars.kind === 'REJECT'
            ? {
                decisionReason: vars.reason,
                decidedByUserId: user?.id ?? null,
                decidedByName: user?.displayName ?? null,
                decidedAt: new Date().toISOString(),
              }
            : {}),
          ...(vars.kind === 'CANCEL'
            ? { cancelReason: 'Cancelled by requester' }
            : {}),
        }
      );
      return { snapshot };
    },
    onError: (err: unknown, vars, context) => {
      rollbackSwapCacheSnapshot(queryClient, context?.snapshot);
      setActionError(
        formatSwapApiErrorMessage(err as Parameters<typeof formatSwapApiErrorMessage>[0])
      );
      setConfirmAction(null);
      void invalidateSwapRelatedQueries(queryClient, teamId, {
        swapId: vars.swap.id,
        shiftId: vars.swap.shiftId,
      });
    },
    onSuccess: async ({ swap, kind }) => {
      setConfirmAction(null);
      setDecisionReason('');
      const toastMessage =
        kind === 'ACCEPT'
          ? 'Swap accepted and queued for manager approval.'
          : kind === 'DECLINE'
          ? 'Swap request declined.'
          : kind === 'CANCEL'
          ? 'Swap request cancelled.'
          : kind === 'APPROVE'
          ? 'Swap approved and shift reassigned.'
          : 'Swap request rejected.';
      showToast({ type: 'success', message: toastMessage });
      queryClient.setQueryData(queryKeys.swapDetail(teamId, swap.id), swap);
      await invalidateSwapRelatedQueries(queryClient, teamId, {
        swapId: swap.id,
        shiftId: swap.shiftId,
      });
    },
  });

  if (detailQuery.isLoading && !liveSwap) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.swaps.detailTitle}
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.swaps}
        />
        <View style={styles.loadingWrapper}>
          <ListSkeleton count={3} variant="swap" />
        </View>
      </SafeAreaView>
    );
  }

  if (!liveSwap) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.swaps.detailTitle}
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.swaps}
        />
        <View style={styles.emptyWrapper}>
          <EmptyState
            icon={<ArrowLeftRight size={24} color={theme.brand.accent} strokeWidth={2} />}
            title={strings.swaps.swapNotFoundTitle}
            message={
              detailQuery.error
                ? formatSwapApiErrorMessage(
                    detailQuery.error as Parameters<typeof formatSwapApiErrorMessage>[0]
                  )
                : strings.swaps.swapNotFoundMessage
            }
            actionLabel={strings.tabs.schedule}
            actionVariant="primary"
            onAction={navigateToSchedule}
          />
        </View>
      </SafeAreaView>
    );
  }

  const statusDisplay = getStatusDisplay(liveSwap.status);
  const { timeRange } = formatShiftTimes(
    liveSwap.shiftStartsAt,
    liveSwap.shiftEndsAt,
    userTimeZone
  );
  const duration = calculateShiftDuration(liveSwap.shiftStartsAt, liveSwap.shiftEndsAt);
  const shiftDateLabel = new Date(liveSwap.shiftStartsAt).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: userTimeZone || undefined,
  });

  const isRequester = liveSwap.requesterUserId === user?.id;
  const isTarget = liveSwap.targetUserId === user?.id;
  const startMs = Date.parse(liveSwap.shiftStartsAt);
  const shiftAlreadyStarted = Number.isFinite(startMs) && startMs <= Date.now();

  const showColleagueActions = canUserRespondToSwap(liveSwap, user?.id);
  const showCancelAction = canUserCancelSwap(liveSwap, user?.id);
  const showManagerActions = canUserDecideSwap(liveSwap, user?.id, activeTeam?.role);
  const showSelfApprovalNotice =
    liveSwap.status === 'PENDING_MANAGER' &&
    isManagerOrOwnerRole(activeTeam?.role) &&
    (isRequester || isTarget);

  const actionsDisabled = isOffline || isRestricted || mutation.isPending;
  const trimmedReason = decisionReason.trim();
  const confirmCopy = getConfirmCopy(confirmAction);

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScreenHeader
          title={strings.swaps.detailTitle}
          subtitle={`Times in ${userTimeZone}`}
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.swaps}
        />

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing || detailQuery.isRefetching}
              onRefresh={handleManualRefresh}
              tintColor={theme.brand.accent}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {isOffline ? <OfflineBanner style={styles.bannerSpacing} /> : null}

            {effectiveAccessState !== 'ACTIVE' ? (
              <RestrictedBanner
                type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
                graceDay={1}
                isOwner={isOwner}
                onPressAction={() => navigateTo('billing')}
                style={styles.bannerSpacing}
              />
            ) : null}

            {actionError ? (
              <View style={styles.bannerSpacing}>
                <ErrorBanner
                  message={actionError}
                  onDismiss={() => setActionError('')}
                />
                {!isOffline ? (
                  <Button
                    label={strings.common.retry}
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      void detailQuery.refetch();
                    }}
                    accessibilityLabel="Refresh swap details"
                    style={styles.retryInlineBtn}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Primary Swap Overview Card */}
            <Card style={styles.sectionCard}>
              <View style={styles.statusHeaderRow}>
                <View style={styles.titleTagRow}>
                  <ArrowLeftRight size={16} color={theme.brand.accent} strokeWidth={2} />
                  <Text style={[styles.typeLabel, { color: theme.brand.accent }]}>
                    One-Way Shift Swap
                  </Text>
                </View>
                <StatusBadge
                  label={statusDisplay.label}
                  variant={statusDisplay.variant}
                  size="sm"
                />
              </View>

              {/* Two-Party Handoff Strip */}
              <View
                style={[
                  styles.partiesStrip,
                  {
                    backgroundColor: theme.surface.inset,
                    borderColor: theme.border.subtle,
                  },
                ]}
              >
                <View style={styles.partyBlock}>
                  <Avatar name={liveSwap.requesterName} size="md" variant="brand" />
                  <Text style={[styles.partyCaption, { color: theme.text.muted }]}>
                    From{isRequester ? ' (You)' : ''}
                  </Text>
                  <Text
                    style={[styles.partyName, { color: theme.text.primary }]}
                    numberOfLines={2}
                  >
                    {liveSwap.requesterName}
                  </Text>
                  {liveSwap.requesterRole ? (
                    <StatusBadge
                      label={formatRoleLabel(liveSwap.requesterRole)}
                      variant="neutral"
                      size="sm"
                    />
                  ) : null}
                </View>

                <ArrowRight size={20} color={theme.text.muted} strokeWidth={2} />

                <View style={styles.partyBlock}>
                  <Avatar name={liveSwap.targetName} size="md" variant="neutral" />
                  <Text style={[styles.partyCaption, { color: theme.text.muted }]}>
                    To{isTarget ? ' (You)' : ''}
                  </Text>
                  <Text
                    style={[styles.partyName, { color: theme.text.primary }]}
                    numberOfLines={2}
                  >
                    {liveSwap.targetName}
                  </Text>
                  {liveSwap.targetRole ? (
                    <StatusBadge
                      label={formatRoleLabel(liveSwap.targetRole)}
                      variant="neutral"
                      size="sm"
                    />
                  ) : null}
                </View>
              </View>

              <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

              {liveSwap.shiftTitle ? (
                <Text style={[styles.shiftTitleText, { color: theme.text.primary }]}>
                  {liveSwap.shiftTitle}
                </Text>
              ) : null}

              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                  Date
                </Text>
                <Text style={[styles.detailValue, { color: theme.text.primary }]}>
                  {shiftDateLabel}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                  Hours
                </Text>
                <Text style={[styles.detailValueTabular, { color: theme.text.primary }]}>
                  {timeRange}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                  Duration
                </Text>
                <Text style={[styles.detailValueTabular, { color: theme.text.primary }]}>
                  {duration}
                </Text>
              </View>

              {liveSwap.requesterNote ? (
                <>
                  <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />
                  <Text style={[styles.notesHeading, { color: theme.text.primary }]}>
                    Requester Note
                  </Text>
                  <Text style={[styles.notesBody, { color: theme.text.secondary }]}>
                    {liveSwap.requesterNote}
                  </Text>
                </>
              ) : null}
            </Card>

            {/* Terminal / Elapsed / Self-Approval Advisories */}
            {shiftAlreadyStarted && !isSwapTerminalStatus(liveSwap.status) ? (
              <View
                style={[
                  styles.warningBox,
                  {
                    backgroundColor: theme.semantic.warning.bg,
                    borderColor: theme.semantic.warning.border,
                  },
                ]}
              >
                <Clock size={16} color={theme.semantic.warning.text} strokeWidth={2} />
                <Text style={[styles.warningText, { color: theme.semantic.warning.text }]}>
                  This shift start time has passed, so swap actions are no longer permitted.
                </Text>
              </View>
            ) : null}

            {showSelfApprovalNotice ? (
              <View
                style={[
                  styles.infoBox,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Info size={16} color={theme.brand.subtleText} strokeWidth={2} />
                <Text style={[styles.warningText, { color: theme.brand.subtleText }]}>
                  {strings.swaps.selfApprovalNotice}
                </Text>
              </View>
            ) : null}

            {/* Audit Timeline & Reasons Card */}
            <Card style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                Request Timeline & Decision
              </Text>

              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                  Requested
                </Text>
                <Text style={[styles.detailValueTabular, { color: theme.text.primary }]}>
                  {formatDateTime(liveSwap.createdAt, userTimeZone)}
                </Text>
              </View>

              {liveSwap.targetRespondedAt ? (
                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                    Colleague Response
                  </Text>
                  <Text style={[styles.detailValueTabular, { color: theme.text.primary }]}>
                    {formatDateTime(liveSwap.targetRespondedAt, userTimeZone)}
                  </Text>
                </View>
              ) : null}

              {liveSwap.decidedAt ? (
                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                    Manager Decision
                  </Text>
                  <Text style={[styles.detailValueTabular, { color: theme.text.primary }]}>
                    {formatDateTime(liveSwap.decidedAt, userTimeZone)}
                  </Text>
                </View>
              ) : null}

              {liveSwap.decidedByName ? (
                <View style={styles.detailRow}>
                  <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                    Reviewed By
                  </Text>
                  <Text style={[styles.detailValue, { color: theme.text.primary }]}>
                    {liveSwap.decidedByName}
                  </Text>
                </View>
              ) : null}

              {liveSwap.decisionReason ? (
                <View
                  style={[
                    styles.reasonCallout,
                    {
                      backgroundColor: theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                >
                  <Text style={[styles.notesHeading, { color: theme.text.primary }]}>
                    Manager Note
                  </Text>
                  <Text style={[styles.notesBody, { color: theme.text.secondary }]}>
                    {liveSwap.decisionReason}
                  </Text>
                </View>
              ) : null}

              {liveSwap.cancelReason ? (
                <View
                  style={[
                    styles.reasonCallout,
                    {
                      backgroundColor: theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                >
                  <Text style={[styles.notesHeading, { color: theme.text.primary }]}>
                    Cancellation Reason
                  </Text>
                  <Text style={[styles.notesBody, { color: theme.text.secondary }]}>
                    {liveSwap.cancelReason}
                  </Text>
                </View>
              ) : null}
            </Card>

            {/* Eligible Owner/Manager Decision Reason & Approve/Reject Tray */}
            {showManagerActions ? (
              <Card style={styles.sectionCard}>
                <TextField
                  label={strings.swaps.decisionReasonLabel}
                  placeholder={strings.swaps.decisionReasonPlaceholder}
                  value={decisionReason}
                  onChangeText={setDecisionReason}
                  multiline
                  maxLength={MAX_REASON_LENGTH}
                  accessibilityLabel={strings.swaps.decisionReasonLabel}
                  helperText={`${decisionReason.trim().length}/${MAX_REASON_LENGTH} characters`}
                />

                <View style={styles.dualActionRow}>
                  <Button
                    label={strings.swaps.reject}
                    variant="destructive"
                    size="lg"
                    isDisabled={actionsDisabled || trimmedReason.length > MAX_REASON_LENGTH}
                    leftIcon={
                      <XCircle size={17} color={theme.action.destructiveText} strokeWidth={2} />
                    }
                    onPress={() => setConfirmAction('REJECT')}
                    accessibilityLabel={strings.swaps.reject}
                    style={styles.flexButton}
                  />
                  <Button
                    label={strings.swaps.approve}
                    variant="primary"
                    size="lg"
                    isDisabled={actionsDisabled || trimmedReason.length > MAX_REASON_LENGTH}
                    leftIcon={
                      <CheckCircle2 size={17} color={theme.action.primaryText} strokeWidth={2} />
                    }
                    onPress={() => setConfirmAction('APPROVE')}
                    accessibilityLabel={strings.swaps.approve}
                    style={styles.flexButton}
                  />
                </View>
              </Card>
            ) : null}

            {/* Colleague Accept / Decline Tray */}
            {showColleagueActions ? (
              <View style={styles.dualActionRow}>
                <Button
                  label={strings.swaps.decline}
                  variant="outline"
                  size="lg"
                  isDisabled={actionsDisabled}
                  onPress={() => setConfirmAction('DECLINE')}
                  accessibilityLabel={strings.swaps.decline}
                  style={styles.flexButton}
                />
                <Button
                  label={strings.swaps.accept}
                  variant="primary"
                  size="lg"
                  isDisabled={actionsDisabled}
                  onPress={() => setConfirmAction('ACCEPT')}
                  accessibilityLabel={strings.swaps.accept}
                  style={styles.flexButton}
                />
              </View>
            ) : null}

            {/* Requester Cancel Button */}
            {showCancelAction ? (
              <View style={styles.singleActionWrap}>
                <Button
                  label={strings.swaps.cancelRequest}
                  variant="destructive"
                  size="lg"
                  isDisabled={actionsDisabled}
                  onPress={() => setConfirmAction('CANCEL')}
                  accessibilityLabel={strings.swaps.cancelRequest}
                />
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmModal
        visible={Boolean(confirmAction)}
        title={confirmCopy.title}
        message={confirmCopy.message}
        confirmLabel={confirmCopy.confirmLabel}
        cancelLabel={strings.common.cancel}
        variant={confirmCopy.variant}
        isLoading={mutation.isPending}
        onConfirm={() => {
          if (confirmAction && liveSwap && !mutation.isPending) {
            mutation.mutate({
              swap: liveSwap,
              kind: confirmAction,
              reason: trimmedReason.length > 0 ? trimmedReason : null,
            });
          }
        }}
        onCancel={() => {
          if (!mutation.isPending) {
            setConfirmAction(null);
          }
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  loadingWrapper: {
    flex: 1,
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  emptyWrapper: {
    flex: 1,
    padding: spacing[4],
    justifyContent: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scrollContent: {
    padding: spacing[4],
    paddingBottom: spacing[8],
  },
  innerContainer: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginBottom: spacing[3],
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginBottom: spacing[3],
  },
  warningText: {
    ...typography.meta,
    flex: 1,
  },
  sectionCard: {
    marginBottom: spacing[4],
  },
  statusHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  titleTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  typeLabel: {
    ...typography.caption,
    fontFamily: typography.headline.fontFamily,
  },
  partiesStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    gap: spacing[2],
  },
  partyBlock: {
    flex: 1,
    alignItems: 'center',
    gap: spacing[1],
  },
  partyCaption: {
    ...typography.caption,
    marginTop: spacing[1],
  },
  partyName: {
    ...typography.bodyMedium,
    textAlign: 'center',
  },
  divider: {
    height: 1,
    marginVertical: spacing[3],
  },
  shiftTitleText: {
    ...typography.title2,
    marginBottom: spacing[2],
  },
  sectionTitle: {
    ...typography.headline,
    marginBottom: spacing[3],
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing[1],
    gap: spacing[2],
  },
  detailLabel: {
    ...typography.meta,
  },
  detailValue: {
    ...typography.bodyMedium,
    flexShrink: 1,
    textAlign: 'right',
  },
  detailValueTabular: {
    ...typography.bodyMedium,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  notesHeading: {
    ...typography.caption,
    fontFamily: typography.headline.fontFamily,
    marginBottom: spacing[1],
  },
  retryInlineBtn: {
    alignSelf: 'flex-start',
  },
  notesBody: {
    ...typography.body,
  },
  reasonCallout: {
    marginTop: spacing[3],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
  },
  dualActionRow: {
    flexDirection: 'row',
    gap: spacing[3],
    marginTop: spacing[3],
  },
  flexButton: {
    flex: 1,
  },
  singleActionWrap: {
    marginTop: spacing[1],
  },
});
