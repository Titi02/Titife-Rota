/**
 * Rota Mobile — SwapsScreen (Stage S2 & S3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-082 & Section 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md & .agents/skills/rota-screen-design/SKILL.md
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Info } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  SwapRequest,
  SwapScope,
  SwapUiFilter,
  applyOptimisticSwapMutationToCache,
  canUserCancelSwap,
  canUserDecideSwap,
  canUserRespondToSwap,
  cancelSwap,
  decideSwap,
  filterSwapsByUiFilter,
  formatSwapApiErrorMessage,
  invalidateSwapRelatedQueries,
  listSwaps,
  respondToSwap,
  rollbackSwapCacheSnapshot,
  toSwapCardStatus,
} from '../services/swapApi';
import { formatLastUpdatedLabel, formatShiftTimes } from '../utils/dateUtils';
import { isManagerOrOwnerRole, isOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, radii, spacing } from '../theme/spacing';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { SwapRequestCard } from '../components/ui/SwapRequestCard';

type QuickActionKind = 'ACCEPT' | 'DECLINE' | 'CANCEL' | 'APPROVE' | 'REJECT';

interface PendingQuickAction {
  swap: SwapRequest;
  kind: QuickActionKind;
}

const FILTER_OPTIONS: ReadonlyArray<{ value: SwapUiFilter; label: string }> = [
  { value: 'ALL', label: strings.swaps.filterAll },
  { value: 'OPEN', label: strings.swaps.filterPending },
  { value: 'PENDING_COLLEAGUE', label: strings.swaps.filterPendingColleague },
  { value: 'PENDING_MANAGER', label: strings.swaps.filterPendingManager },
  { value: 'RESOLVED', label: strings.swaps.filterResolved },
];

function formatSwapDateLabel(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  try {
    return date.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: timeZone || undefined,
    });
  } catch {
    return date.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }
}

function getCardUserRole(role?: string | null): 'owner' | 'manager' | 'staff' {
  const lower = String(role ?? 'staff').toLowerCase();
  if (lower === 'owner') return 'owner';
  if (lower === 'manager') return 'manager';
  return 'staff';
}

function getQuickActionConfirmCopy(action: PendingQuickAction | null): {
  title: string;
  message: string;
  confirmLabel: string;
  variant: 'default' | 'destructive';
} {
  switch (action?.kind) {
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

export const SwapsScreen: React.FC = () => {
  const { activeTeam, user, userTimeZone, navigateTo, navigateToSwap, navigateToSchedule } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const isOwner = isOwnerRole(activeTeam?.role);
  const effectiveAccessState = activeTeam?.accessState ?? 'UNKNOWN';
  const canReviewSwaps = isManagerOrOwnerRole(activeTeam?.role);
  const isRestricted = isTeamWriteRestricted(effectiveAccessState);
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  const [scope, setScope] = useState<SwapScope>('mine');
  const [statusFilter, setStatusFilter] = useState<SwapUiFilter>('ALL');
  const [pendingAction, setPendingAction] = useState<PendingQuickAction | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string | null>(null);
  const [isManualRefreshing, setIsManualRefreshing] = useState<boolean>(false);

  const effectiveScope: SwapScope = canReviewSwaps ? scope : 'mine';

  const mineQuery = useQuery({
    queryKey: queryKeys.swaps(teamId, 'mine'),
    queryFn: async () => {
      if (!teamId) throw new Error('No active workspace selected.');
      const res = await listSwaps(teamId, { scope: 'mine' });
      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to load your swaps.');
      }
      setLastUpdatedIso(new Date().toISOString());
      return res.data;
    },
    enabled: Boolean(teamId),
  });

  const reviewQuery = useQuery({
    queryKey: queryKeys.swaps(teamId, 'review'),
    queryFn: async () => {
      if (!teamId) throw new Error('No active workspace selected.');
      const res = await listSwaps(teamId, { scope: 'review' });
      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to load swap review queue.');
      }
      setLastUpdatedIso(new Date().toISOString());
      return res.data;
    },
    enabled: Boolean(teamId && canReviewSwaps),
  });

  const activeQuery = effectiveScope === 'review' ? reviewQuery : mineQuery;

  const refreshActiveScope = useCallback(async () => {
    if (isOffline || !teamId) return;
    setIsManualRefreshing(true);
    try {
      await Promise.all([
        mineQuery.refetch(),
        ...(canReviewSwaps ? [reviewQuery.refetch()] : []),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  }, [canReviewSwaps, isOffline, mineQuery, reviewQuery, teamId]);

  useAppForegroundEffect(() => {
    if (!isOffline && teamId) {
      void mineQuery.refetch();
      if (canReviewSwaps) {
        void reviewQuery.refetch();
      }
    }
  });

  const pendingReviewBadgeCount = useMemo(() => {
    const list = reviewQuery.data ?? [];
    return list.filter((s) =>
      canUserDecideSwap(s, user?.id, activeTeam?.role)
    ).length;
  }, [activeTeam?.role, reviewQuery.data, user?.id]);

  const displayedSwaps = useMemo(() => {
    const rawList = activeQuery.data ?? [];
    return filterSwapsByUiFilter(rawList, statusFilter);
  }, [activeQuery.data, statusFilter]);

  const quickActionMutation = useMutation({
    mutationFn: async (action: PendingQuickAction) => {
      const { swap, kind } = action;
      const res =
        kind === 'ACCEPT' || kind === 'DECLINE'
          ? await respondToSwap(teamId, swap.id, kind)
          : kind === 'CANCEL'
            ? await cancelSwap(teamId, swap.id)
            : await decideSwap(teamId, swap.id, { decision: kind });

      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to complete swap action.');
      }
      return { swap: res.data, kind };
    },
    onMutate: async (action) => {
      setActionError('');
      await queryClient.cancelQueries({ queryKey: queryKeys.swapsAll(teamId) });
      const nextStatus =
        action.kind === 'ACCEPT'
          ? 'PENDING_MANAGER'
          : action.kind === 'DECLINE'
            ? 'DECLINED'
            : action.kind === 'CANCEL'
              ? 'CANCELLED'
              : action.kind === 'APPROVE'
                ? 'APPROVED'
                : 'REJECTED';
      const snapshot = applyOptimisticSwapMutationToCache(
        queryClient,
        action.swap,
        nextStatus
      );
      return { snapshot };
    },
    onError: (err: unknown, _action, context) => {
      rollbackSwapCacheSnapshot(queryClient, context?.snapshot);
      setActionError(
        formatSwapApiErrorMessage(err as Parameters<typeof formatSwapApiErrorMessage>[0])
      );
      setPendingAction(null);
      void invalidateSwapRelatedQueries(queryClient, teamId);
    },
    onSuccess: async ({ swap, kind }) => {
      setPendingAction(null);
      const toastMessage =
        kind === 'ACCEPT'
          ? 'Swap accepted and sent for manager review.'
          : kind === 'DECLINE'
            ? 'Swap request declined.'
            : kind === 'CANCEL'
              ? 'Swap request cancelled.'
              : kind === 'APPROVE'
                ? 'Swap approved and shift reassigned.'
                : 'Swap request rejected.';
      showToast({ type: 'success', message: toastMessage });
      await invalidateSwapRelatedQueries(queryClient, teamId, {
        swapId: swap.id,
        shiftId: swap.shiftId,
      });
    },
  });

  const confirmCopy = getQuickActionConfirmCopy(pendingAction);
  const mutationsDisabled = isOffline || isRestricted || quickActionMutation.isPending;

  const listHeaderElement = useMemo(
    () => (
      <View style={styles.headerBlock}>
        {isOffline ? (
          <OfflineBanner
            lastUpdated={lastUpdatedIso ? formatLastUpdatedLabel(lastUpdatedIso) : undefined}
            style={styles.bannerSpacing}
          />
        ) : null}

        {!hasTopShellBanner && effectiveAccessState !== 'ACTIVE' ? (
          <RestrictedBanner
            type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
            style={styles.bannerSpacing}
          />
        ) : null}

        {actionError ? (
          <ErrorBanner
            message={actionError}
            onDismiss={() => setActionError('')}
            style={styles.bannerSpacing}
          />
        ) : null}

        {activeQuery.error && activeQuery.data ? (
          <ErrorBanner
            message={formatSwapApiErrorMessage(activeQuery.error)}
            style={styles.bannerSpacing}
          />
        ) : null}

        {canReviewSwaps ? (
          <SegmentedControl<SwapScope>
            value={effectiveScope}
            onChange={(nextScope) => {
              setScope(nextScope);
              setActionError('');
            }}
            accessibilityLabel="Swap list view"
            options={[
              { value: 'mine', label: strings.swaps.tabMine },
              {
                value: 'review',
                label: strings.swaps.tabReview,
                badgeCount: pendingReviewBadgeCount,
              },
            ]}
            style={styles.segmentedControl}
          />
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          {FILTER_OPTIONS.map((opt) => {
            const isSelected = statusFilter === opt.value;
            return (
              <Pressable
                key={opt.value}
                onPress={() => setStatusFilter(opt.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`Filter swaps by ${opt.label}`}
                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                style={({ pressed }) => [
                  styles.filterChip,
                  {
                    backgroundColor: isSelected
                      ? theme.brand.accent
                      : theme.surface.card,
                    borderColor: isSelected
                      ? theme.brand.accent
                      : theme.border.default,
                  },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    {
                      color: isSelected
                        ? theme.action.primaryText
                        : theme.text.primary,
                    },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    ),
    [
      actionError,
      activeQuery,
      canReviewSwaps,
      effectiveScope,
      isOffline,
      isRestricted,
      lastUpdatedIso,
      pendingReviewBadgeCount,
      statusFilter,
      theme,
    ]
  );

  const renderSwapItem = useCallback(
    ({ item }: { item: SwapRequest }) => {
      const { timeRange } = formatShiftTimes(
        item.shiftStartsAt,
        item.shiftEndsAt,
        userTimeZone
      );
      const isRequester = item.requesterUserId === user?.id;
      const isTarget = item.targetUserId === user?.id;

      const allowRespond = !mutationsDisabled && canUserRespondToSwap(item, user?.id);
      const allowCancel = !mutationsDisabled && canUserCancelSwap(item, user?.id);
      const allowDecide =
        !mutationsDisabled &&
        canUserDecideSwap(item, user?.id, activeTeam?.role);

      return (
        <View style={styles.cardWrapper}>
          <SwapRequestCard
            swapId={item.id}
            requesterName={item.requesterName}
            recipientName={item.targetName}
            shiftDateLabel={formatSwapDateLabel(item.shiftStartsAt, userTimeZone)}
            originalShiftTime={timeRange}
            shiftTitle={item.shiftTitle ?? undefined}
            requesterNote={item.requesterNote ?? undefined}
            status={toSwapCardStatus(item.status)}
            userRole={getCardUserRole(activeTeam?.role)}
            isCurrentUserRequester={isRequester}
            isCurrentUserRecipient={isTarget}
            isSubmitting={
              quickActionMutation.isPending &&
              quickActionMutation.variables?.swap.id === item.id
            }
            onPress={() => navigateToSwap(item)}
            onAccept={
              allowRespond
                ? () => setPendingAction({ swap: item, kind: 'ACCEPT' })
                : undefined
            }
            onDecline={
              allowRespond
                ? () => setPendingAction({ swap: item, kind: 'DECLINE' })
                : undefined
            }
            onCancel={
              allowCancel
                ? () => setPendingAction({ swap: item, kind: 'CANCEL' })
                : undefined
            }
            onApprove={
              allowDecide
                ? () => setPendingAction({ swap: item, kind: 'APPROVE' })
                : undefined
            }
            onReject={
              allowDecide
                ? () => setPendingAction({ swap: item, kind: 'REJECT' })
                : undefined
            }
          />
        </View>
      );
    },
    [
      activeTeam?.role,
      mutationsDisabled,
      navigateToSwap,
      quickActionMutation.isPending,
      quickActionMutation.variables?.swap.id,
      user?.id,
      userTimeZone,
    ]
  );

  const renderEmptyComponent = useCallback(() => {
    if (activeQuery.isLoading && !activeQuery.data) {
      return <ListSkeleton count={3} variant="swap" />;
    }

    if (activeQuery.isError && !activeQuery.data) {
      return (
        <EmptyState
          icon={<ArrowLeftRight size={24} color={theme.brand.accent} strokeWidth={2} />}
          title={strings.swaps.loadErrorTitle}
          message={formatSwapApiErrorMessage(activeQuery.error)}
          actionLabel={strings.common.retry}
          actionVariant="primary"
          onAction={() => {
            void activeQuery.refetch();
          }}
        />
      );
    }

    if (statusFilter !== 'ALL') {
      return (
        <EmptyState
          icon={<ArrowLeftRight size={24} color={theme.brand.accent} strokeWidth={2} />}
          title={strings.swaps.emptyFilterTitle}
          message={strings.swaps.emptyFilterMessage}
          actionLabel={strings.swaps.filterAll}
          actionVariant="outline"
          onAction={() => setStatusFilter('ALL')}
        />
      );
    }

    if (effectiveScope === 'review') {
      return (
        <EmptyState
          icon={<ArrowLeftRight size={24} color={theme.brand.accent} strokeWidth={2} />}
          title={strings.swaps.emptyReviewTitle}
          message={strings.swaps.emptyReviewMessage}
        />
      );
    }

    return (
      <EmptyState
        icon={<ArrowLeftRight size={24} color={theme.brand.accent} strokeWidth={2} />}
        title={strings.swaps.emptyMineTitle}
        message={strings.swaps.emptyMineMessage}
        actionLabel={strings.tabs.schedule}
        actionVariant="outline"
        onAction={navigateToSchedule}
      />
    );
  }, [activeQuery, effectiveScope, navigateToSchedule, statusFilter, theme.brand.accent]);

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.swaps.screenTitle}
        subtitle={`${activeTeam?.teamName || 'Workspace'} (${activeTeam?.role || 'Staff'})`}
      />

      <View style={styles.listContainer}>
        <FlashList
          data={displayedSwaps}
          keyExtractor={(item) => item.id}
          renderItem={renderSwapItem}
          ListHeaderComponent={listHeaderElement}
          ListEmptyComponent={renderEmptyComponent}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing || activeQuery.isRefetching}
              onRefresh={refreshActiveScope}
              tintColor={theme.brand.accent}
            />
          }
        />
      </View>

      <ConfirmModal
        visible={Boolean(pendingAction)}
        title={confirmCopy.title}
        message={confirmCopy.message}
        confirmLabel={confirmCopy.confirmLabel}
        cancelLabel={strings.common.cancel}
        variant={confirmCopy.variant}
        isLoading={quickActionMutation.isPending}
        onConfirm={() => {
          if (pendingAction && !quickActionMutation.isPending) {
            quickActionMutation.mutate(pendingAction);
          }
        }}
        onCancel={() => {
          if (!quickActionMutation.isPending) {
            setPendingAction(null);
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
  listContainer: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContent: {
    padding: spacing[4],
    paddingBottom: spacing[8],
  },
  headerBlock: {
    marginBottom: spacing[2],
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginBottom: spacing[3],
  },
  noticeText: {
    ...typography.meta,
    flex: 1,
  },
  segmentedControl: {
    marginBottom: spacing[3],
  },
  filterChipsRow: {
    flexDirection: 'row',
    gap: spacing[2],
    paddingBottom: spacing[2],
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radii.full,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterChipText: {
    ...typography.caption,
  },
  cardWrapper: {
    marginBottom: spacing[3],
  },
});

