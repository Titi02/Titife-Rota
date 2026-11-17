/**
 * Rota Mobile — ShiftDetailScreen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 & 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.3 & Section 8
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, CalendarOff, Pencil, Trash2 } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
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
import { StatusBadge } from '../components/ui/StatusBadge';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { radii, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import {
  formatRoleLabel,
  isManagerOrOwnerRole,
  isTeamWriteRestricted,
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
  const isOwnerOrManager = isManagerOrOwnerRole(activeTeam?.role);

  const shiftQuery = useQuery({
    queryKey: ['shift', teamId, targetShiftId],
    queryFn: async () => {
      if (!teamId || !targetShiftId) {
        throw new Error('Shift reference unavailable.');
      }
      const res = await fetchShiftDetail(teamId, targetShiftId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Shift not found.');
      }
      return res.data;
    },
    initialData: selectedShift ?? undefined,
    enabled: Boolean(teamId && targetShiftId && !isFixture),
  });

  const liveShift = shiftQuery.data ?? selectedShift;

  const mySwapsQuery = useQuery({
    queryKey: queryKeys.swaps(teamId, 'mine'),
    queryFn: async () => {
      const res = await listSwaps(teamId, { scope: 'mine' });
      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to load swaps.');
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
        throw res.error ?? new Error('Unable to load swap review queue.');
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
          title="Shift Details"
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.schedule}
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
          title="Shift Details"
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.schedule}
        />
        <View style={styles.emptyWrapper}>
          <EmptyState
            icon={<CalendarOff size={24} color={theme.brand.accent} strokeWidth={2} />}
            title="Shift Not Found"
            message={
              shiftQuery.error instanceof Error
                ? shiftQuery.error.message
                : 'The selected shift is no longer available in this workspace.'
            }
            actionLabel="Return to Schedule"
            actionVariant="primary"
            onAction={navigateToSchedule}
          />
        </View>
      </SafeAreaView>
    );
  }

  const duration = calculateShiftDuration(liveShift.startsAt, liveShift.endsAt);
  const { timeRange } = formatShiftTimes(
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

  const isCurrentUser = liveShift.assigneeUserId === user?.id;
  const isWorkspaceRestricted = isTeamWriteRestricted(activeTeam?.accessState);
  const mutationsDisabled = isOffline || isFixture || isWorkspaceRestricted;
  const swapEligibility = canUserInitiateSwapForShift(liveShift, user?.id);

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

    const res = await deleteShift(activeTeam.teamId, liveShift.id);
    setIsDeleting(false);
    setIsDeleteConfirmVisible(false);

    if (!res.success) {
      setDeleteError(res.error?.message || 'Failed to delete shift.');
      return;
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['shifts', activeTeam.teamId] }),
      queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
      queryClient.removeQueries({
        queryKey: ['shift', activeTeam.teamId, liveShift.id],
      }),
    ]);

    showToast({ type: 'success', message: 'Shift deleted from schedule.' });
    handleBack();
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.container}>
        <ScreenHeader
          title="Shift Details"
          subtitle={`Times in ${userTimeZone}`}
          onBack={handleBack}
          backLabel={canGoBack ? strings.common.back : strings.tabs.schedule}
          badge={
            liveShift.isFixture ? (
              <StatusBadge label="Preview Fixture" variant="warning" size="sm" />
            ) : undefined
          }
        />

        <ScrollView
          style={styles.scrollContent}
          contentContainerStyle={styles.scrollContentContainer}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {isOffline && <OfflineBanner style={styles.bannerSpacing} />}

            {deleteError ? (
              <ErrorBanner
                message={deleteError}
                onDismiss={() => setDeleteError('')}
                style={styles.bannerSpacing}
              />
            ) : null}

            {/* Main Shift Metadata Card */}
            <Card style={styles.metaCard}>
              <View style={styles.assigneeRow}>
                <View style={styles.assigneeInfo}>
                  <Avatar
                    name={liveShift.assigneeName}
                    size="md"
                    variant={isCurrentUser ? 'brand' : 'neutral'}
                    style={styles.avatar}
                  />
                  <View style={styles.nameColumn}>
                    <Text style={[styles.assigneeName, { color: theme.text.primary }]}>
                      {liveShift.assigneeName}
                    </Text>
                    <View style={styles.badgesRow}>
                      {isCurrentUser && (
                        <StatusBadge label={strings.common.youBadge} variant="brand" size="sm" />
                      )}
                      <StatusBadge
                        label={formatRoleLabel(liveShift.role)}
                        variant="neutral"
                        size="sm"
                      />
                      {activeSwapStatusLabel ? (
                        <StatusBadge
                          label={activeSwapStatusLabel}
                          variant={
                            toSwapCardStatus(
                              (matchingActiveSwap?.status ??
                                liveShift.activeSwapStatus ??
                                'PENDING_COLLEAGUE') as SwapRequest['status']
                            ) === 'pending_manager'
                              ? 'info'
                              : 'warning'
                          }
                          size="sm"
                        />
                      ) : null}
                    </View>
                  </View>
                </View>
              </View>

              {(liveShift.title || liveShift.station) && (
                <Text style={[styles.shiftTitleText, { color: theme.text.primary }]}>
                  {liveShift.title || liveShift.station}
                </Text>
              )}

              <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

              <View style={styles.detailRow}>
                <Text style={[styles.detailLabel, { color: theme.text.secondary }]}>
                  Date
                </Text>
                <Text style={[styles.detailValue, { color: theme.text.primary }]}>
                  {formattedDate}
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

              {liveShift.notes && (
                <>
                  <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />
                  <Text style={[styles.notesLabel, { color: theme.text.primary }]}>
                    Notes & Instructions
                  </Text>
                  <Text style={[styles.notesText, { color: theme.text.secondary }]}>
                    {liveShift.notes}
                  </Text>
                </>
              )}
            </Card>

            {/* Active Swap Callout */}
            {activeSwapStatusLabel ? (
              <Card
                style={{
                  ...styles.actionNoticeCard,
                  backgroundColor: theme.brand.subtleBg,
                  borderColor: theme.brand.subtleBorder,
                }}
              >
                <Text style={[styles.actionNoticeTitle, { color: theme.brand.subtleText }]}>
                  {activeSwapStatusLabel}
                </Text>
                <Text style={[styles.actionNoticeText, { color: theme.brand.subtleText }]}>
                  {matchingActiveSwap
                    ? `Swap request from ${matchingActiveSwap.requesterName} to ${matchingActiveSwap.targetName}.`
                    : 'A shift swap request is currently active on this shift.'}
                </Text>
                {canViewSwapDetails ? (
                  <Button
                    label={strings.swaps.viewSwapDetails}
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      if (matchingActiveSwap) {
                        navigateToSwap(matchingActiveSwap);
                      } else {
                        switchTab('swaps');
                      }
                    }}
                    accessibilityLabel={strings.swaps.viewSwapDetails}
                    style={styles.dismissBtn}
                  />
                ) : null}
              </Card>
            ) : null}

            {/* Role-Based Actions */}
            <View style={styles.actionsContainer}>
              {isCurrentUser && !liveShift.activeSwapStatus && (
                <Button
                  label={strings.swaps.requestSwapAction}
                  variant="primary"
                  size="lg"
                  isDisabled={mutationsDisabled || !swapEligibility.allowed}
                  leftIcon={
                    <ArrowLeftRight
                      size={17}
                      color={theme.action.primaryText}
                      strokeWidth={2}
                    />
                  }
                  onPress={() => navigateToRequestSwap(liveShift)}
                  accessibilityLabel={strings.swaps.requestSwapAction}
                  style={styles.actionButton}
                />
              )}

              {isCurrentUser &&
              !liveShift.activeSwapStatus &&
              !swapEligibility.allowed &&
              swapEligibility.reason ? (
                <View
                  style={[
                    styles.swapDisabledHint,
                    {
                      backgroundColor: theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                >
                  <Text style={[styles.swapDisabledHintText, { color: theme.text.secondary }]}>
                    {swapEligibility.reason}
                  </Text>
                </View>
              ) : null}

              {isOwnerOrManager && (
                <>
                  <Button
                    label="Edit Shift"
                    variant="outline"
                    size="lg"
                    isDisabled={mutationsDisabled}
                    leftIcon={<Pencil size={17} color={theme.brand.accent} strokeWidth={2} />}
                    onPress={() => navigateToEditShift(liveShift)}
                    accessibilityLabel="Edit Shift"
                    style={styles.actionButton}
                  />

                  <Button
                    label="Delete Shift"
                    variant="destructive"
                    size="lg"
                    isDisabled={mutationsDisabled || isDeleting}
                    isLoading={isDeleting}
                    leftIcon={
                      <Trash2 size={17} color={theme.action.destructiveText} strokeWidth={2} />
                    }
                    onPress={() => setIsDeleteConfirmVisible(true)}
                    accessibilityLabel="Delete Shift"
                  />
                </>
              )}
            </View>
          </View>
        </ScrollView>
      </View>

      <ConfirmModal
        visible={isDeleteConfirmVisible}
        title="Delete Shift?"
        message={`This removes ${liveShift.assigneeName}'s shift (${timeRange}) from the schedule. Any open swaps on this shift will also be cancelled.`}
        confirmLabel="Delete Shift"
        cancelLabel={strings.common.cancel}
        variant="destructive"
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
  container: {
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
    flex: 1,
  },
  scrollContentContainer: {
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
  metaCard: {
    marginBottom: spacing[4],
  },
  assigneeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[3],
  },
  assigneeInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  avatar: {
    marginRight: spacing[3],
  },
  nameColumn: {
    flex: 1,
    gap: spacing[1],
  },
  assigneeName: {
    ...typography.title2,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1] + 2,
  },
  shiftTitleText: {
    ...typography.headline,
    marginBottom: spacing[2],
  },
  divider: {
    height: 1,
    marginVertical: spacing[3],
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing[1] + 2,
    gap: spacing[3],
    flexWrap: 'wrap',
  },
  detailLabel: {
    ...typography.bodyMedium,
  },
  detailValue: {
    ...typography.bodyMedium,
    fontWeight: '600',
    textAlign: 'right',
    flexShrink: 1,
  },
  detailValueTabular: {
    ...typography.numeralMd,
    fontWeight: '600',
    textAlign: 'right',
  },
  notesLabel: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginBottom: spacing[1],
  },
  notesText: {
    ...typography.body,
  },
  actionNoticeCard: {
    marginBottom: spacing[4],
  },
  actionNoticeTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  actionNoticeText: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  dismissBtn: {
    alignSelf: 'flex-start',
  },
  swapDisabledHint: {
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
  },
  swapDisabledHintText: {
    ...typography.meta,
  },
  actionsContainer: {
    marginTop: spacing[2],
    gap: spacing[3],
  },
  actionButton: {
    marginBottom: spacing[1],
  },
});
