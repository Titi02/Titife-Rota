/**
 * Rota Mobile, ShiftDetailScreen (redesign: design-reference ShiftDetail)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 & 12.2; REDESIGN_HANDOFF.md
 *
 * Mint summary card (status pills, title, date), Starts / Ends / Total tiles, the assignee card,
 * location and notes, the active-swap callout, and role-based actions: Request shift swap for the
 * assignee, Edit and Delete for Owners and Managers with a confirm sheet. Queries, swap lookup,
 * eligibility and delete behaviour are unchanged.
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  CalendarOff,
  Clock,
  FileText,
  MapPin,
  Pencil,
  Trash2,
  ArrowDownToLine,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { useAppStore } from '../state/appStore';
import { queryKeys } from '../state/queryClient';
import { fetchShiftDetail, deleteShift } from '../services/scheduleApi';
import {
  SwapRequest,
  canUserInitiateSwapForShift,
  isSwapActiveStatus,
  listSwaps,
  toSwapCardStatus,
} from '../services/swapApi';
import { calculateShiftDuration, formatShiftTimes } from '../utils/dateUtils';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Avatar } from '../components/ui/Avatar';
import { Banner } from '../components/ui/Banner';
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { DetailTile } from '../components/ui/DetailTile';
import { InfoRow } from '../components/ui/InfoRow';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import {
  formatRoleLabel,
  isManagerOrOwnerRole,
} from '../utils/roles';
import { strings } from '../strings/en';

export const ShiftDetailScreen: React.FC = () => {
  const {
    selectedShift,
    routeTokens,
    activeTeam,
    user,
    userTimeZone,
    goBack,
    canGoBack,
    switchTab,
    navigateToSchedule,
    navigateToEditShift,
    navigateToRequestSwap,
    navigateToSwap,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const [deleteError, setDeleteError] = useState<string>('');
  const [isDeleteConfirmVisible, setIsDeleteConfirmVisible] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const teamId = activeTeam?.teamId ?? '';
  const targetShiftId = selectedShift?.id ?? routeTokens.shiftId ?? null;
  const isFixture = Boolean(selectedShift?.isFixture);
  // BUG-036: gate shift mutations on fresh authoritative team access (called unconditionally at top).
  const {
    isRestricted: isWorkspaceRestricted,
    effectiveRole,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const isOwnerOrManager = isManagerOrOwnerRole(effectiveRole);

  const shiftQuery = useQuery({
    queryKey: queryKeys.shiftDetail(teamId, targetShiftId ?? ''),
    queryFn: async () => {
      if (!teamId || !targetShiftId) {
        throw new Error(strings.shiftDetail.referenceUnavailable);
      }
      const res = await fetchShiftDetail(teamId, targetShiftId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.shiftDetail.loadFailed);
      }
      return res.data;
    },
    placeholderData: selectedShift ?? undefined,
    enabled: Boolean(teamId && targetShiftId && !isFixture),
  });

  useFocusRefetch(
    () => {
      if (teamId && targetShiftId && !isFixture) {
        void Promise.all([shiftQuery.refetch(), teamDetailsQuery.refetch()]);
      }
    },
    { enabled: Boolean(teamId && targetShiftId && !isFixture), isOffline }
  );

  const liveShift = shiftQuery.data ?? selectedShift;

  const mySwapsQuery = useQuery({
    queryKey: queryKeys.swaps(teamId, 'mine'),
    queryFn: async () => {
      const res = await listSwaps(teamId, { scope: 'mine' });
      if (!res.success || !res.data) {
        throw res.error ?? new Error(strings.shiftDetail.swapsLoadFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && liveShift?.activeSwapStatus && !isFixture),
  });

  const reviewSwapsQuery = useQuery({
    queryKey: queryKeys.swaps(teamId, 'review'),
    queryFn: async () => {
      const res = await listSwaps(teamId, { scope: 'review' });
      if (!res.success || !res.data) {
        throw res.error ?? new Error(strings.shiftDetail.reviewLoadFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwnerOrManager && liveShift?.activeSwapStatus && !isFixture),
  });

  const handleBack = () => {
    if (canGoBack) {
      goBack();
    } else {
      navigateToSchedule();
    }
  };

  if (shiftQuery.isLoading && !liveShift) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.shiftDetail.title}
          onBack={handleBack}
          backLabel={canGoBack ? undefined : strings.tabs.schedule.toLowerCase()}
        />
        <View style={styles.loadingWrapper}>
          <ListSkeleton count={2} variant="shift" />
        </View>
      </SafeAreaView>
    );
  }

  if (!liveShift) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.shiftDetail.title}
          onBack={handleBack}
          backLabel={canGoBack ? undefined : strings.tabs.schedule.toLowerCase()}
        />
        <View style={styles.emptyWrapper}>
          <EmptyState
            iconComponent={CalendarOff}
            tone="amber"
            variant="plain"
            title={strings.shiftDetail.notFoundTitle}
            message={
              shiftQuery.error instanceof Error
                ? shiftQuery.error.message
                : strings.shiftDetail.notFoundMessage
            }
            actionLabel={strings.shiftDetail.backToSchedule}
            actionVariant="primary"
            onAction={navigateToSchedule}
          />
        </View>
      </SafeAreaView>
    );
  }

  const duration = calculateShiftDuration(liveShift.startsAt, liveShift.endsAt);
  const { startTime, endTime, timeRange, isOvernight, formattedEndTime, endDateFormatted } = formatShiftTimes(
    liveShift.startsAt,
    liveShift.endsAt,
    userTimeZone
  );
  const shiftDate = new Date(liveShift.startsAt);
  const formattedDate = shiftDate.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: userTimeZone || undefined,
  });
  const shiftTitle = liveShift.title || liveShift.station || strings.shiftDetail.fallbackTitle;
  const locationText = liveShift.title && liveShift.station ? liveShift.station : null;

  const isCurrentUser = liveShift.assigneeUserId === user?.id;
  const mutationsDisabled = isOffline || isFixture || isWorkspaceRestricted;
  const swapEligibility = canUserInitiateSwapForShift(liveShift, user?.id, {
    memberCount: teamDetailsQuery.data?.memberCount,
  });

  const matchingActiveSwap: SwapRequest | null = (() => {
    const candidates = [
      ...(mySwapsQuery.data ?? []),
      ...(reviewSwapsQuery.data ?? []),
    ];
    return (
      candidates.find(
        (swap) => swap.shiftId === liveShift.id && isSwapActiveStatus(swap.status)
      ) ?? null
    );
  })();

  const activeSwapStatusLabel =
    liveShift.activeSwapStatus === 'PENDING_MANAGER' ||
      matchingActiveSwap?.status === 'PENDING_MANAGER'
      ? strings.swaps.pendingManager
      : liveShift.activeSwapStatus === 'PENDING_COLLEAGUE' ||
        matchingActiveSwap?.status === 'PENDING_COLLEAGUE'
        ? strings.swaps.pendingColleague
        : liveShift.activeSwapStatus
          ? strings.shifts.pendingSwap
          : null;

  const canViewSwapDetails = Boolean(matchingActiveSwap) || Boolean(liveShift.activeSwapStatus && (isCurrentUser || isOwnerOrManager));

  const handleConfirmDelete = async () => {
    if (!activeTeam?.teamId || isDeleting) return;
    setIsDeleting(true);
    setDeleteError('');

    try {
      const res = await deleteShift(activeTeam.teamId, liveShift.id);

      if (!res.success) {
        if (res.error?.code === 'FORBIDDEN') {
          void refreshUserProfileAndTeams();
        }
        setDeleteError(res.error?.message || strings.shiftDetail.deleteFailed);
        return;
      }

      // P1-5: Cancel and remove the deleted shift detail cache FIRST, and exclude
      // that deleted detail key from prefix invalidation so it never triggers a 404 refetch.
      const deletedDetailKey = queryKeys.shiftDetail(activeTeam.teamId, liveShift.id);
      await queryClient.cancelQueries({ queryKey: deletedDetailKey, exact: true });
      queryClient.removeQueries({ queryKey: deletedDetailKey, exact: true });

      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (query) => {
            const key = query.queryKey;
            if (key[0] !== 'shifts' || key[1] !== activeTeam.teamId) return false;
            return !(key[2] === 'detail' && key[3] === liveShift.id);
          },
        }),
        queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.swapsAll(activeTeam.teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(activeTeam.teamId) }),
      ]);

      showToast({ type: 'success', message: strings.shiftDetail.deletedToast });
      handleBack();
    } catch (err) {
      setDeleteError(
        err instanceof Error && err.message ? err.message : strings.shiftDetail.deleteFailed
      );
    } finally {
      setIsDeleting(false);
      setIsDeleteConfirmVisible(false);
    }
  };

  const swapTone =
    toSwapCardStatus(
      (matchingActiveSwap?.status ?? liveShift.activeSwapStatus ?? 'PENDING_COLLEAGUE') as SwapRequest['status']
    ) === 'pending_manager'
      ? 'info'
      : 'warning';

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.shiftDetail.title}
        subtitle={strings.shiftDetail.timesIn(userTimeZone)}
        onBack={handleBack}
        backLabel={canGoBack ? undefined : strings.tabs.schedule.toLowerCase()}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isOffline ? <OfflineBanner /> : null}

        {deleteError ? <ErrorBanner message={deleteError} onDismiss={() => setDeleteError('')} /> : null}

        {/* Summary */}
        <Card variant="mint" style={styles.hero}>
          <View style={styles.pills}>
            <StatusBadge label={formatRoleLabel(liveShift.role)} variant="neutral" />
            {isCurrentUser ? <StatusBadge label={strings.common.youBadge} variant="brand" /> : null}
            {isOvernight && endDateFormatted ? (
              <StatusBadge label={strings.shifts.endsOnDate(endDateFormatted)} variant="info" />
            ) : null}
            {activeSwapStatusLabel ? <StatusBadge label={activeSwapStatusLabel} variant={swapTone} /> : null}
            {liveShift.isFixture ? <StatusBadge label={strings.shiftDetail.previewBadge} accent="amberAlt" /> : null}
          </View>
          <View style={styles.heroText}>
            <Text style={[styles.heroTitle, { color: theme.text.primary }]} accessibilityRole="header">
              {shiftTitle}
            </Text>
            <View style={styles.dateRow}>
              <Calendar size={15} color={theme.brand.subtleText} strokeWidth={2} />
              <Text style={[styles.dateText, { color: theme.brand.subtleText }]}>{formattedDate}</Text>
            </View>
          </View>
        </Card>

        {/* Time */}
        <View style={styles.tiles} accessibilityLabel={timeRange}>
          <DetailTile icon={ArrowRight} label={strings.shiftDetail.startsLabel} value={startTime} accent="green" />
          <DetailTile
            icon={ArrowDownToLine}
            label={isOvernight && endDateFormatted ? `${strings.shiftDetail.endsLabel} (${endDateFormatted})` : strings.shiftDetail.endsLabel}
            value={endTime}
            accent="purple"
          />
          <DetailTile icon={Clock} label={strings.shiftDetail.totalLabel} value={duration} accent="blue" />
        </View>

        {/* Assignee */}
        <Card variant="outlined" style={styles.assigneeCard}>
          <Avatar name={liveShift.assigneeName} size="lg" variant={isCurrentUser ? 'brand' : 'auto'} />
          <View style={styles.assigneeText}>
            <Text style={[styles.assigneeCaption, { color: theme.text.muted }]}>{strings.shiftDetail.assignedTo}</Text>
            <View style={styles.assigneeNameRow}>
              <Text style={[styles.assigneeName, { color: theme.text.primary }]} numberOfLines={2}>
                {liveShift.assigneeName}
              </Text>
              {isCurrentUser ? <StatusBadge label={strings.common.youBadge} accent="blue" /> : null}
            </View>
          </View>
        </Card>

        {/* Location and notes */}
        {locationText || liveShift.notes ? (
          <Card variant="outlined" style={styles.detailsCard}>
            {locationText ? (
              <InfoRow
                icon={MapPin}
                label={strings.shiftDetail.locationLabel}
                value={locationText}
                showDivider={Boolean(liveShift.notes)}
              />
            ) : null}
            {liveShift.notes ? (
              <InfoRow icon={FileText} label={strings.shiftDetail.notesLabel} value={liveShift.notes} />
            ) : null}
          </Card>
        ) : null}

        {/* Active swap callout */}
        {activeSwapStatusLabel ? (
          <Banner
            tone={swapTone}
            icon={ArrowLeftRight}
            title={activeSwapStatusLabel}
            message={
              matchingActiveSwap
                ? strings.shiftDetail.swapFromTo(matchingActiveSwap.requesterName, matchingActiveSwap.targetName)
                : strings.shiftDetail.swapActiveGeneric
            }
            actionLabel={canViewSwapDetails ? strings.swaps.viewSwapDetails : undefined}
            onAction={
              canViewSwapDetails
                ? () => {
                  if (matchingActiveSwap) {
                    navigateToSwap(matchingActiveSwap);
                  } else {
                    switchTab('swaps');
                  }
                }
                : undefined
            }
            isAnnounced={false}
          />
        ) : null}

        {/* Role-based actions */}
        <View style={styles.actions}>
          {isCurrentUser && !liveShift.activeSwapStatus ? (
            <Button
              label={strings.swaps.requestSwapAction}
              variant="primary"
              size="lg"
              isDisabled={mutationsDisabled || !swapEligibility.allowed}
              leftIcon={<ArrowLeftRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
              onPress={() => navigateToRequestSwap(liveShift)}
              accessibilityLabel={strings.swaps.requestSwapAction}
            />
          ) : null}

          {isCurrentUser && !liveShift.activeSwapStatus && !swapEligibility.allowed && swapEligibility.reason ? (
            <Banner tone="neutral" message={swapEligibility.reason} isAnnounced={false} />
          ) : null}

          {isOwnerOrManager ? (
            <View style={styles.managerRow}>
              <Button
                label={strings.shiftDetail.editAction}
                variant="outline"
                size="md"
                isDisabled={mutationsDisabled}
                leftIcon={<Pencil size={16} color={theme.action.outlineText} strokeWidth={2} />}
                onPress={() => navigateToEditShift(liveShift)}
                accessibilityLabel={strings.shiftDetail.editAction}
                style={styles.managerButton}
              />
              <Button
                label={strings.shiftDetail.deleteAction}
                variant="dangerOutline"
                size="md"
                isDisabled={mutationsDisabled || isDeleting}
                isLoading={isDeleting}
                leftIcon={<Trash2 size={16} color={theme.semantic.error.text} strokeWidth={2} />}
                onPress={() => setIsDeleteConfirmVisible(true)}
                accessibilityLabel={strings.shiftDetail.deleteAction}
                style={styles.managerButton}
              />
            </View>
          ) : null}
        </View>
      </ScrollView>

      <ConfirmModal
        visible={isDeleteConfirmVisible}
        title={strings.shiftDetail.deleteConfirmTitle}
        message={strings.shiftDetail.deleteConfirmMessage(shiftTitle, formattedDate)}
        confirmLabel={strings.shiftDetail.deleteConfirmButton}
        cancelLabel={strings.common.cancel}
        variant="destructive"
        icon={Trash2}
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setIsDeleteConfirmVisible(false)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[8],
    gap: 14,
  },
  hero: {
    padding: 18,
    gap: spacing[3],
  },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  heroText: {
    gap: 4,
  },
  heroTitle: {
    ...typography.title1,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dateText: {
    ...typography.body,
  },
  tiles: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  assigneeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
    paddingHorizontal: 14,
  },
  assigneeText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  assigneeCaption: {
    ...typography.meta,
  },
  assigneeNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  assigneeName: {
    ...typography.cardTitle,
    flexShrink: 1,
  },
  detailsCard: {
    paddingVertical: spacing[1],
    paddingHorizontal: 14,
  },
  actions: {
    marginTop: spacing[2],
    gap: spacing[3],
  },
  managerRow: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  managerButton: {
    flex: 1,
  },
});
