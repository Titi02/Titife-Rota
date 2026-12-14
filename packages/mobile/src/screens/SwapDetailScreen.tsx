/**
 * Rota Mobile, SwapDetailScreen (redesign: design-reference SwapDetail)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-082 & Section 12
 *
 * Mint status card (badge, headline, one-line explanation), the shift being swapped with both
 * people, the reason, a three-step progress timeline (requested, colleague acceptance, manager
 * approval), and the actions this viewer may take. The timeline is a view of the swap state
 * machine only. Permissions, optimistic updates, rollback and refresh are unchanged.
 */

import React, { useCallback, useMemo, useState } from 'react';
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
import { useIsFocused } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Calendar, Clock, FileText, Info, XCircle, CheckCircle2 } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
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
import { accessStateToBannerStatus, isManagerOrOwnerRole, isOwnerRole, shouldShowSubscriptionBanner } from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, layout, radii, spacing } from '../theme/spacing';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { InfoRow } from '../components/ui/InfoRow';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { BadgeVariant, StatusBadge } from '../components/ui/StatusBadge';
import { StepTimeline, TimelineStep, TimelineStepKind } from '../components/ui/StepProgress';
import { SwapParties } from '../components/ui/SwapParties';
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

/** Short "17 Nov, 12:00" for timeline notes. */
function formatShortDateTime(iso: string | null, timeZone?: string): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  try {
    return parsed.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    });
  } catch {
    return '';
  }
}

/** View of the swap state machine as three steps. Display only. */
function buildTimeline(swap: SwapRequest, timeZone?: string): TimelineStep[] {
  const step = (title: string, note: string, kind: TimelineStepKind): TimelineStep => ({
    title,
    note,
    kind,
    stateLabel: strings.swaps.stepState[kind],
  });
  const withTime = (label: string, iso: string | null) => {
    const when = formatShortDateTime(iso, timeZone);
    return when ? strings.swaps.personAt(label, when) : label;
  };
  const accepted = Boolean(swap.targetRespondedAt);

  const colleague = (): [string, TimelineStepKind] => {
    switch (swap.status) {
      case 'PENDING_COLLEAGUE':
        return [strings.swaps.stepNoteAwaitingResponse, 'current'];
      case 'PENDING_MANAGER':
      case 'APPROVED':
      case 'REJECTED':
        return [withTime(strings.swaps.stepNoteAccepted, swap.targetRespondedAt), 'done'];
      case 'DECLINED':
        return [withTime(strings.swaps.stepNoteDeclined, swap.targetRespondedAt), 'failed'];
      case 'EXPIRED':
        return accepted
          ? [withTime(strings.swaps.stepNoteAccepted, swap.targetRespondedAt), 'done']
          : [strings.swaps.stepNoteExpired, 'waiting'];
      case 'CANCELLED':
      default:
        return accepted
          ? [withTime(strings.swaps.stepNoteAccepted, swap.targetRespondedAt), 'done']
          : [strings.swaps.stepNoteCancelled, 'waiting'];
    }
  };

  const manager = (): [string, TimelineStepKind] => {
    switch (swap.status) {
      case 'PENDING_COLLEAGUE':
        return [strings.swaps.stepNoteWaitingColleague, 'waiting'];
      case 'PENDING_MANAGER':
        return [strings.swaps.stepNoteAwaitingReview, 'current'];
      case 'APPROVED':
        return [
          withTime(
            swap.decidedByName ? strings.swaps.reviewedBy(swap.decidedByName) : strings.swaps.stepNoteApproved,
            swap.decidedAt
          ),
          'done',
        ];
      case 'REJECTED':
        return [
          withTime(
            swap.decidedByName ? strings.swaps.reviewedBy(swap.decidedByName) : strings.swaps.stepNoteRejected,
            swap.decidedAt
          ),
          'failed',
        ];
      case 'DECLINED':
        return [strings.swaps.stepNoteNotNeeded, 'waiting'];
      case 'EXPIRED':
        return [strings.swaps.stepNoteExpired, 'waiting'];
      case 'CANCELLED':
      default:
        return [strings.swaps.stepNoteCancelled, 'waiting'];
    }
  };

  const [colleagueNote, colleagueKind] = colleague();
  const [managerNote, managerKind] = manager();
  return [
    step(strings.swaps.stepRequested, withTime(swap.requesterName, swap.createdAt), 'done'),
    step(strings.swaps.stepColleague, strings.swaps.personAt(swap.targetName, colleagueNote), colleagueKind),
    step(strings.swaps.stepManager, managerNote, managerKind),
  ];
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
    refreshUserProfileAndTeams,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const targetSwapId =
    route?.params?.swapId ?? routeTokens.swapId ?? selectedSwap?.id ?? null;
  // BUG-036 & P1-6: swap decisions require fresh authoritative team access & role.
  const {
    isRestricted,
    isVerificationError,
    retryVerification,
    effectiveRole,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const isOwner = isOwnerRole(effectiveRole);
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;

  const [decisionReason, setDecisionReason] = useState<string>('');
  const [confirmAction, setConfirmAction] = useState<DetailActionKind | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const { scrollViewRef, scrollToError } = useFormScrollToError();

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
        throw new Error(strings.swaps.identifierUnavailable);
      }
      const res = await fetchSwapDetail(teamId, targetSwapId);
      if (!res.success || !res.data) {
        throw res.error ?? new Error(strings.swaps.notFoundError);
      }
      return res.data;
    },
    placeholderData: initialSwap,
    enabled: Boolean(teamId && targetSwapId),
  });

  const liveSwap = detailQuery.data ?? initialSwap ?? null;
  const isFocused = useIsFocused();
  const isActiveSwap = Boolean(liveSwap && !isSwapTerminalStatus(liveSwap.status));

  const handleSwapSyncRefresh = useCallback(() => {
    if (!isOffline && teamId && targetSwapId) {
      void Promise.all([detailQuery.refetch(), teamDetailsQuery.refetch()]);
    }
  }, [detailQuery, isOffline, targetSwapId, teamDetailsQuery, teamId]);

  useAppForegroundEffect(
    handleSwapSyncRefresh,
    useMemo(
      () => ({
        scope: teamId && targetSwapId ? `team:${teamId}:swap:${targetSwapId}` : undefined,
        enabled: isFocused && Boolean(teamId && targetSwapId),
      }),
      [isFocused, targetSwapId, teamId]
    )
  );

  useFocusRefetch(handleSwapSyncRefresh, {
    enabled: Boolean(teamId && targetSwapId),
    isOffline,
    refetchIntervalMs: isActiveSwap ? 20_000 : undefined,
  });

  const handleManualRefresh = useCallback(async () => {
    if (isOffline || !targetSwapId) return;
    setIsRefreshing(true);
    try {
      await Promise.all([detailQuery.refetch(), teamDetailsQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [detailQuery, isOffline, targetSwapId, teamDetailsQuery]);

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
        throw res.error ?? new Error(strings.swaps.actionFailed);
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
            ? { cancelReason: strings.swaps.cancelledByRequester }
            : {}),
        }
      );
      return { snapshot };
    },
    onError: (err: unknown, vars, context) => {
      rollbackSwapCacheSnapshot(queryClient, context?.snapshot);
      const errObj = err as { status?: number; code?: string } | null;
      if (errObj?.status === 403 || errObj?.code === 'FORBIDDEN') {
        void refreshUserProfileAndTeams();
      }
      const msg = formatSwapApiErrorMessage(
        err as Parameters<typeof formatSwapApiErrorMessage>[0]
      );
      setActionError(msg);
      setConfirmAction(null);
      scrollToError({ message: msg });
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
          ? strings.swaps.toastAccepted
          : kind === 'DECLINE'
            ? strings.swaps.toastDeclined
            : kind === 'CANCEL'
              ? strings.swaps.toastCancelled
              : kind === 'APPROVE'
                ? strings.swaps.toastApproved
                : strings.swaps.toastRejected;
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
          backLabel={canGoBack ? undefined : strings.tabs.swaps.toLowerCase()}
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
          backLabel={canGoBack ? undefined : strings.tabs.swaps.toLowerCase()}
        />
        <View style={styles.emptyWrapper}>
          <EmptyState
            iconComponent={ArrowLeftRight}
            tone="amber"
            variant="plain"
            title={strings.swaps.swapNotFoundTitle}
            message={
              detailQuery.error
                ? formatSwapApiErrorMessage(detailQuery.error as Parameters<typeof formatSwapApiErrorMessage>[0])
                : strings.swaps.swapNotFoundMessage
            }
            actionLabel={strings.shiftDetail.backToSchedule}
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
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: userTimeZone || undefined,
  });

  const isRequester = liveSwap.requesterUserId === user?.id;
  const isTarget = liveSwap.targetUserId === user?.id;
  const startMs = Date.parse(liveSwap.shiftStartsAt);
  const shiftAlreadyStarted = Number.isFinite(startMs) && startMs <= Date.now();

  const showColleagueActions = canUserRespondToSwap(liveSwap, user?.id);
  const showCancelAction = canUserCancelSwap(liveSwap, user?.id);
  const showManagerActions = canUserDecideSwap(liveSwap, user?.id, effectiveRole);
  const showSelfApprovalNotice =
    liveSwap.status === 'PENDING_MANAGER' &&
    isManagerOrOwnerRole(effectiveRole) &&
    (isRequester || isTarget);

  const actionsDisabled = isOffline || isRestricted || mutation.isPending;
  const trimmedReason = decisionReason.trim();
  const confirmCopy = getConfirmCopy(confirmAction);

  const headline = strings.swaps.headline[liveSwap.status](liveSwap.targetName);
  const subline = strings.swaps.subline[liveSwap.status](liveSwap.targetName, liveSwap.requesterName);
  const timeline = buildTimeline(liveSwap, userTimeZone);
  const hasAnyAction = showManagerActions || showColleagueActions || showCancelAction;

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScreenHeader
          title={strings.swaps.detailTitle}
          subtitle={strings.shiftDetail.timesIn(userTimeZone)}
          onBack={handleBack}
          backLabel={canGoBack ? undefined : strings.tabs.swaps.toLowerCase()}
        />

        <ScrollView
          ref={scrollViewRef}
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
          {isOffline ? <OfflineBanner /> : null}

          {shouldShowSubscriptionBanner(effectiveAccessState) ? (
            <RestrictedBanner
              type={toRestrictedBannerType(effectiveAccessState)}
              graceDay={1}
              isOwner={isOwner}
              onPressAction={() => navigateTo('billing')}
              style={styles.flush}
            />
          ) : isVerificationError && !isOffline ? (
            <Banner
              tone="warning"
              title={strings.banners.verificationErrorTitle}
              message={strings.banners.verificationErrorMessage}
              actionLabel={strings.banners.verificationErrorAction}
              onAction={() => void retryVerification()}
            />
          ) : null}

          {actionError ? (
            <View style={styles.section}>
              <ErrorBanner message={actionError} onDismiss={() => setActionError('')} />
              {!isOffline ? (
                <Button
                  label={strings.common.retry}
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    void detailQuery.refetch();
                  }}
                  accessibilityLabel={strings.swaps.refreshA11y}
                  style={styles.inlineButton}
                />
              ) : null}
            </View>
          ) : null}

          {/* Status */}
          <Card variant="mint" style={styles.hero}>
            <StatusBadge label={statusDisplay.label} variant={statusDisplay.variant} size="md" style={styles.heroBadge} />
            <Text style={[styles.headline, { color: theme.text.primary }]} accessibilityRole="header">
              {headline}
            </Text>
            <Text style={[styles.subline, { color: theme.brand.subtleText }]}>{subline}</Text>
          </Card>

          {/* Shift being swapped */}
          <Card variant="outlined" style={styles.shiftCard}>
            <SwapParties
              from={{
                name: liveSwap.requesterName,
                displayName: isRequester ? strings.swaps.youSuffix(liveSwap.requesterName) : undefined,
                caption: strings.swaps.givesUp,
              }}
              to={{
                name: liveSwap.targetName,
                displayName: isTarget ? strings.swaps.youSuffix(liveSwap.targetName) : undefined,
                caption: strings.swaps.takesOver,
              }}
            />
            <View style={[styles.shiftBox, { backgroundColor: theme.canvas.background }]}>
              {liveSwap.shiftTitle ? (
                <Text style={[styles.shiftTitle, { color: theme.text.primary }]}>{liveSwap.shiftTitle}</Text>
              ) : null}
              <View style={styles.shiftMetaRow}>
                <Calendar size={14} color={theme.text.secondary} strokeWidth={2} />
                <Text style={[styles.shiftMeta, { color: theme.text.secondary }]}>
                  {`${shiftDateLabel}, ${strings.shifts.rangeWithDuration(timeRange, duration)}`}
                </Text>
              </View>
            </View>
            {liveSwap.requesterNote ? (
              <View style={styles.reason}>
                <Text style={[styles.reasonLabel, { color: theme.text.muted }]}>{strings.swaps.reasonLabel}</Text>
                <Text style={[styles.reasonBody, { color: theme.text.primary }]}>{liveSwap.requesterNote}</Text>
              </View>
            ) : null}
          </Card>

          {shiftAlreadyStarted && !isSwapTerminalStatus(liveSwap.status) ? (
            <Banner tone="warning" icon={Clock} message={strings.swaps.shiftStartedNotice} />
          ) : null}

          {showSelfApprovalNotice ? <Banner tone="info" icon={Info} message={strings.swaps.selfApprovalNotice} /> : null}

          {/* Progress */}
          <Card variant="outlined" style={styles.progressCard}>
            <Text style={[styles.progressTitle, { color: theme.text.primary }]} accessibilityRole="header">
              {strings.swaps.progressTitle}
            </Text>
            <StepTimeline steps={timeline} />
            {liveSwap.decisionReason ? (
              <InfoRow icon={FileText} label={strings.swaps.managerNoteLabel} value={liveSwap.decisionReason} />
            ) : null}
            {liveSwap.cancelReason ? (
              <InfoRow icon={FileText} label={strings.swaps.cancelReasonLabel} value={liveSwap.cancelReason} />
            ) : null}
          </Card>

          {/* Actions */}
          {showManagerActions ? (
            <View style={styles.section}>
              <TextField
                label={strings.swaps.decisionReasonLabel}
                labelAccessory={
                  <Text style={[styles.counter, { color: theme.text.muted }]}>
                    {`${decisionReason.trim().length}/${MAX_REASON_LENGTH}`}
                  </Text>
                }
                placeholder={strings.swaps.decisionReasonPlaceholder}
                value={decisionReason}
                onChangeText={setDecisionReason}
                multiline
                maxLength={MAX_REASON_LENGTH}
                accessibilityLabel={strings.swaps.decisionReasonLabel}
              />
              <Button
                label={strings.swaps.approveAction}
                variant="primary"
                size="lg"
                isDisabled={actionsDisabled || trimmedReason.length > MAX_REASON_LENGTH}
                leftIcon={<CheckCircle2 size={18} color={theme.action.primaryText} strokeWidth={2} />}
                onPress={() => setConfirmAction('APPROVE')}
                accessibilityLabel={strings.swaps.approveAction}
              />
              <Button
                label={strings.swaps.reject}
                variant="dangerOutline"
                size="md"
                isDisabled={actionsDisabled || trimmedReason.length > MAX_REASON_LENGTH}
                leftIcon={<XCircle size={17} color={theme.semantic.error.text} strokeWidth={2} />}
                onPress={() => setConfirmAction('REJECT')}
                accessibilityLabel={strings.swaps.reject}
              />
            </View>
          ) : null}

          {showColleagueActions ? (
            <View style={styles.section}>
              <Button
                label={strings.swaps.acceptAction}
                variant="primary"
                size="lg"
                isDisabled={actionsDisabled}
                onPress={() => setConfirmAction('ACCEPT')}
                accessibilityLabel={strings.swaps.acceptAction}
              />
              <Button
                label={strings.swaps.decline}
                variant="outline"
                size="md"
                isDisabled={actionsDisabled}
                onPress={() => setConfirmAction('DECLINE')}
                accessibilityLabel={strings.swaps.decline}
              />
            </View>
          ) : null}

          {showCancelAction ? (
            <Button
              label={strings.swaps.cancelRequest}
              variant="dangerOutline"
              size="md"
              isDisabled={actionsDisabled}
              onPress={() => setConfirmAction('CANCEL')}
              accessibilityLabel={strings.swaps.cancelRequest}
            />
          ) : null}

          {!hasAnyAction ? (
            <Card variant="outlined" style={styles.nothingCard}>
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.nothingText, { color: theme.text.secondary }]}
              >
                {isSwapTerminalStatus(liveSwap.status) ? strings.swaps.nothingToDoClosed : strings.swaps.nothingToDoOpen}
              </Text>
            </Card>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmModal
        visible={Boolean(confirmAction)}
        title={confirmCopy.title}
        message={confirmCopy.message}
        confirmLabel={confirmCopy.confirmLabel}
        cancelLabel={strings.common.cancel}
        variant={confirmCopy.variant}
        icon={confirmCopy.variant === 'destructive' ? XCircle : ArrowLeftRight}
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
    padding: layout.screenPadding,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  emptyWrapper: {
    flex: 1,
    padding: layout.screenPadding,
    justifyContent: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[12],
    gap: 14,
  },
  flush: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  section: {
    gap: spacing[3],
  },
  inlineButton: {
    alignSelf: 'flex-start',
  },
  hero: {
    padding: 18,
    gap: 10,
  },
  heroBadge: {
    alignSelf: 'flex-start',
  },
  headline: {
    ...typography.title1,
    fontSize: 24,
    lineHeight: 30,
  },
  subline: {
    ...typography.body,
  },
  shiftCard: {
    borderRadius: 18,
    padding: 14,
    gap: spacing[3],
  },
  shiftBox: {
    borderRadius: radii.field,
    padding: spacing[3],
    gap: 6,
  },
  shiftTitle: {
    ...typography.cardTitle,
    fontWeight: '700',
  },
  shiftMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shiftMeta: {
    ...typography.bodySm,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  reason: {
    gap: 2,
  },
  reasonLabel: {
    ...typography.meta,
  },
  reasonBody: {
    ...typography.body,
    flexShrink: 1,
  },
  progressCard: {
    borderRadius: 18,
    paddingTop: spacing[4],
    paddingHorizontal: 14,
    paddingBottom: spacing[2],
    gap: spacing[3],
  },
  progressTitle: {
    ...typography.cardTitle,
    fontSize: 14,
    fontWeight: '700',
  },
  counter: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  nothingCard: {
    borderRadius: 18,
    paddingVertical: spacing[3],
    paddingHorizontal: 14,
  },
  nothingText: {
    ...typography.bodySm,
    textAlign: 'center',
  },
});
