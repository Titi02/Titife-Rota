/**
 * Rota Mobile, TeamRosterScreen (redesign: design-reference TeamRoster)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 5.6 & 12; REDESIGN_HANDOFF.md
 *
 * Title row with the Owner-only Invite button, the mint seat card, search, the Members / Invites
 * control (Owners only), members as one grouped card, and pending invites with Revoke.
 * Queries, the revoke mutation, refresh and role rules are unchanged.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, Text, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFloatingTabBarInset } from '../components/ui/BottomTabBar';
import { useIsFocused } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Mail, Search, UserPlus, Users, X } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  TeamInviteSummary,
  TeamMemberSummary,
  computeSeatUtilization,
  fetchTeamInvites,
  fetchTeamMembers,
  filterTeamMembers,
  formatTeamApiErrorMessage,
  resolveRosterLastUpdatedIso,
  revokeTeamInvite,
} from '../services/teamApi';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
import { formatLastUpdatedLabel } from '../utils/dateUtils';
import {
  accessStateToBannerStatus,
  formatRoleLabel,
  isOwnerRole,
  normalizeRole,
  shouldShowSubscriptionBanner,
} from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, layout, spacing } from '../theme/spacing';
import { Avatar } from '../components/ui/Avatar';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListGroupItemFrame, ListRow } from '../components/ui/ListGroup';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { OwnerBadge } from '../components/ui/OwnerBadge';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SeatUsageIndicator } from '../components/ui/SeatUsageIndicator';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { StatusBadge, BadgeVariant } from '../components/ui/StatusBadge';
import { TextField } from '../components/ui/TextField';

type RosterSection = 'members' | 'invites';

/** Owner uses the dark Owner pill; Manager the mint pill; Staff the neutral pill (design-reference TeamRoster). */
const RoleBadge: React.FC<{ role: string }> = ({ role }) => {
  const normalized = normalizeRole(role);
  const label = formatRoleLabel(role);
  if (normalized === 'Owner') return <OwnerBadge label={label} />;
  return <StatusBadge label={label} variant={normalized === 'Manager' ? 'brand' : 'neutral'} />;
};

function getInviteStatusVariant(status: TeamInviteSummary['status']): BadgeVariant {
  switch (status) {
    case 'ACCEPTED':
      return 'success';
    case 'REVOKED':
      return 'neutral';
    case 'EXPIRED':
      return 'error';
    case 'PENDING':
    default:
      return 'warning';
  }
}

function formatShortCalendarDate(iso: string, timeZone?: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '--';
  try {
    return getCachedDateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timeZone || undefined,
    }).format(parsed);
  } catch {
    return getCachedDateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);
  }
}

export const TeamRosterScreen: React.FC = () => {
  const tabBarInset = useFloatingTabBarInset();
  const {
    activeTeam,
    user,
    userTimeZone,
    navigateTo,
    navigateToInviteStaff,
    navigateToMember,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  const [section, setSection] = useState<RosterSection>('members');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [invitePendingRevoke, setInvitePendingRevoke] =
    useState<TeamInviteSummary | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [isManualRefreshing, setIsManualRefreshing] = useState<boolean>(false);

  // BUG-036: single authoritative teamDetails query shared across entitlement gate and roster UI.
  const {
    isRestricted: isWorkspaceRestricted,
    isConfirmedRestricted,
    isVerificationError,
    retryVerification,
    teamDetailsQuery,
  } = useTeamWriteAccess();

  const effectiveRole = teamDetailsQuery.data?.myRole ?? activeTeam?.role ?? 'Staff';
  const isOwner = isOwnerRole(effectiveRole);
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;

  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId),
    queryFn: async () => {
      if (!teamId) return [] as TeamMemberSummary[];
      const res = await fetchTeamMembers(teamId);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      return res.data;
    },
    enabled: Boolean(teamId),
  });

  const invitesQuery = useQuery({
    queryKey: queryKeys.teamInvites(teamId),
    queryFn: async () => {
      if (!teamId) return [] as TeamInviteSummary[];
      const res = await fetchTeamInvites(teamId);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  const revokeMutation = useMutation({
    mutationFn: async (inviteId: string) => {
      if (!teamId) {
        throw new Error('No active workspace selected.');
      }
      const res = await revokeTeamInvite(teamId, inviteId);
      if (!res.success) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
    },
    onSuccess: async () => {
      setActionError('');
      setInvitePendingRevoke(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamInvitesAll(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId) }),
      ]);
      showToast({
        type: 'success',
        message: `${strings.team.revokeInviteSuccessTitle}: ${strings.team.revokeInviteSuccessMessage}`,
      });
    },
    onError: (err) => {
      setInvitePendingRevoke(null);
      setActionError(err instanceof Error ? err.message : strings.team.revokeInviteFailed);
    },
  });

  const refreshAll = useCallback(async () => {
    if (!teamId || isOffline) return;
    await Promise.all([
      teamDetailsQuery.refetch(),
      membersQuery.refetch(),
      ...(isOwner ? [invitesQuery.refetch()] : []),
    ]);
  }, [teamId, isOffline, isOwner, teamDetailsQuery, membersQuery, invitesQuery]);

  const handleForegroundRefresh = useCallback(() => {
    void refreshAll();
  }, [refreshAll]);

  useAppForegroundEffect(
    handleForegroundRefresh,
    useMemo(() => ({ scope: teamId ? `team:${teamId}:roster` : undefined, enabled: isFocused }), [teamId, isFocused])
  );

  useFocusRefetch(handleForegroundRefresh, {
    enabled: Boolean(teamId),
    isOffline,
    refetchIntervalMs: 60_000,
  });

  useEffect(() => {
    if (section === 'invites' && isOwner && teamId && !isOffline) {
      void invitesQuery.refetch();
    }
  }, [section, isOwner, teamId, isOffline, invitesQuery.refetch]);

  const handleManualRefresh = async () => {
    if (isOffline) return;
    setIsManualRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const activeSection: RosterSection = isOwner ? section : 'members';
  const lastUpdatedIso = useMemo(
    () =>
      resolveRosterLastUpdatedIso({
        activeSection,
        hasMembersData: membersQuery.data !== undefined,
        membersDataUpdatedAt: membersQuery.dataUpdatedAt,
        membersIsError: membersQuery.isError,
        hasInvitesData: invitesQuery.data !== undefined,
        invitesDataUpdatedAt: invitesQuery.dataUpdatedAt,
        invitesIsError: invitesQuery.isError,
        hasTeamDetailsData: teamDetailsQuery.data !== undefined,
        teamDetailsDataUpdatedAt: teamDetailsQuery.dataUpdatedAt,
      }),
    [
      activeSection,
      membersQuery.data,
      membersQuery.dataUpdatedAt,
      membersQuery.isError,
      invitesQuery.data,
      invitesQuery.dataUpdatedAt,
      invitesQuery.isError,
      teamDetailsQuery.data,
      teamDetailsQuery.dataUpdatedAt,
    ]
  );
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const filteredMembers = useMemo(
    () => filterTeamMembers(members, searchQuery),
    [members, searchQuery]
  );
  const invites = useMemo(() => invitesQuery.data ?? [], [invitesQuery.data]);
  const pendingInvitesCount = useMemo(
    () =>
      invites.length > 0
        ? invites.filter((inv) => inv.status === 'PENDING').length
        : teamDetailsQuery.data?.pendingInviteCount ?? 0,
    [invites, teamDetailsQuery.data?.pendingInviteCount]
  );

  const seatStats = useMemo(
    () => computeSeatUtilization(teamDetailsQuery.data),
    [teamDetailsQuery.data]
  );

  const teamName =
    teamDetailsQuery.data?.teamName ??
    activeTeam?.teamName ??
    strings.team.rosterSubtitleFallback;

  const isLoadingMembersInitial = membersQuery.isLoading && !membersQuery.data;
  const isLoadingInvitesInitial = invitesQuery.isLoading && !invitesQuery.data;

  const inviteBlocked = isOffline || isWorkspaceRestricted || seatStats.isFull;

  const renderMemberItem = useCallback(
    ({ item: member, index }: { item: TeamMemberSummary; index: number }) => {
      const isSelf = member.userId === user?.id;
      const memberRoleLabel = formatRoleLabel(member.role);
      const isLast = index === filteredMembers.length - 1;

      return (
        <ListGroupItemFrame isFirst={index === 0} isLast={isLast}>
          <ListRow
            title={member.displayName}
            titleAccessory={isSelf ? <StatusBadge label={strings.common.youBadge} accent="blue" /> : undefined}
            subtitle={strings.team.joinedOn(formatShortCalendarDate(member.joinedAt, userTimeZone))}
            leading={<Avatar name={member.displayName} size="lg" />}
            accessory={<RoleBadge role={member.role} />}
            onPress={() => navigateToMember(member)}
            showDivider={!isLast}
            accessibilityLabel={strings.team.memberRowA11y(member.displayName, memberRoleLabel, isSelf)}
            accessibilityHint={strings.team.memberRowHint}
            style={styles.memberRow}
          />
        </ListGroupItemFrame>
      );
    },
    [filteredMembers.length, navigateToMember, user?.id, userTimeZone]
  );

  const renderInviteItem = useCallback(
    ({ item: invite }: { item: TeamInviteSummary }) => {
      const isPending = invite.status === 'PENDING';
      const isRevokingThis = revokeMutation.isPending && invitePendingRevoke?.id === invite.id;
      const targetDisplay = invite.email || strings.team.linkInviteTarget;

      return (
        <Card variant="outlined" style={styles.inviteCard}>
          <View style={styles.inviteHeaderRow}>
            <Avatar
              name={targetDisplay}
              size="lg"
              isPending
              icon={invite.channel === 'EMAIL' ? Mail : Link2}
            />
            <View style={styles.inviteTextCol}>
              <Text style={[styles.inviteTarget, { color: theme.text.primary }]} numberOfLines={1}>
                {targetDisplay}
              </Text>
              <Text style={[styles.inviteMeta, styles.tabularNums, { color: theme.text.muted }]}>
                {strings.team.inviteMeta(
                  formatRoleLabel(invite.role),
                  formatShortCalendarDate(invite.createdAt, userTimeZone),
                  formatShortCalendarDate(invite.expiresAt, userTimeZone)
                )}
              </Text>
            </View>
            <StatusBadge
              label={strings.team.inviteStatus[invite.status] ?? invite.status}
              variant={getInviteStatusVariant(invite.status)}
            />
          </View>

          {isPending ? (
            <Button
              label={strings.team.revokeInviteAction}
              variant="dangerOutline"
              size="md"
              isDisabled={isOffline || isWorkspaceRestricted || isRevokingThis}
              isLoading={isRevokingThis}
              onPress={() => {
                if (isWorkspaceRestricted) return;
                setActionError('');
                setInvitePendingRevoke(invite);
              }}
              accessibilityLabel={strings.team.revokeInviteA11y(targetDisplay)}
              accessibilityHint={strings.team.revokeInviteHint}
            />
          ) : null}
        </Card>
      );
    },
    [invitePendingRevoke?.id, isOffline, isWorkspaceRestricted, revokeMutation.isPending, theme.text.muted, theme.text.primary, userTimeZone]
  );

  const details = teamDetailsQuery.data;

  const listHeader = (
    <View style={styles.headerBlock}>
      <ScreenHeader
        title={strings.team.rosterTitle}
        subtitle={teamName}
        style={styles.flushHeader}
        rightAction={
          isOwner ? (
            <Button
              label={strings.team.inviteHeaderAction}
              variant="primary"
              size="sm"
              isDisabled={inviteBlocked}
              leftIcon={<UserPlus size={18} color={theme.action.primaryText} strokeWidth={2} />}
              onPress={navigateToInviteStaff}
              accessibilityLabel={strings.team.inviteHeaderA11y}
              accessibilityHint={strings.team.inviteHeaderHint}
              style={styles.inviteButton}
            />
          ) : undefined
        }
      />

      {isOffline ? (
        <OfflineBanner
          lastUpdated={
            lastUpdatedIso ? formatLastUpdatedLabel(lastUpdatedIso, userTimeZone) : undefined
          }
        />
      ) : null}

      {!hasTopShellBanner && shouldShowSubscriptionBanner(effectiveAccessState) ? (
        <RestrictedBanner
          type={toRestrictedBannerType(effectiveAccessState)}
          graceDay={1}
          isOwner={isOwner}
          onPressAction={() => navigateTo('billing')}
          style={styles.flush}
        />
      ) : null}

      {actionError ? <ErrorBanner message={actionError} onDismiss={() => setActionError('')} /> : null}

      {details ? (
        <SeatUsageIndicator
          tone="mint"
          seatsUsed={seatStats.seatsUsed}
          seatLimit={seatStats.seatLimit}
          planTier={details.planTier}
          activeSeats={details.activeSeats}
          pendingInvites={details.pendingInviteCount}
        />
      ) : null}

      {isOwner && isConfirmedRestricted ? (
        <Banner
          tone="error"
          message={
            effectiveAccessState === 'NO_SUBSCRIPTION'
              ? strings.team.inviteMemberBlockedNoSub
              : strings.team.inviteMemberBlockedRestricted
          }
          actionLabel={
            effectiveAccessState === 'NO_SUBSCRIPTION'
              ? strings.banners.noSubscriptionAction
              : strings.team.upgradeSeatsAction
          }
          onAction={() => navigateTo('billing')}
        />
      ) : isOwner && isVerificationError && !isOffline ? (
        <Banner
          tone="warning"
          title={strings.banners.verificationErrorTitle}
          message={strings.banners.verificationErrorMessage}
          actionLabel={strings.banners.verificationErrorAction}
          onAction={() => void retryVerification()}
        />
      ) : null}

      {isOwner && !isWorkspaceRestricted && seatStats.isFull ? (
        <Banner
          tone="warning"
          message={strings.team.inviteMemberBlockedFull}
          actionLabel={strings.team.upgradeSeatsAction}
          onAction={() => navigateTo('billing')}
        />
      ) : null}

      {!isOwner ? <Banner tone="neutral" message={strings.team.readOnlyRosterNotice} isAnnounced={false} /> : null}

      {activeSection === 'members' ? (
        <TextField
          label=""
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder={strings.team.searchPlaceholder}
          accessibilityLabel={strings.team.searchAccessibilityLabel}
          leftIcon={<Search size={18} color={theme.text.muted} strokeWidth={2} />}
          rightAccessory={
            searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery('')}
                accessibilityRole="button"
                accessibilityLabel={strings.team.clearSearchLabel}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.clearSearchButton}
              >
                <X size={18} color={theme.text.secondary} strokeWidth={2} />
              </Pressable>
            ) : undefined
          }
        />
      ) : null}

      {isOwner ? (
        <SegmentedControl<RosterSection>
          options={[
            { value: 'members', label: strings.team.tabMembers, badgeCount: members.length },
            { value: 'invites', label: strings.team.tabInvites, badgeCount: pendingInvitesCount },
          ]}
          value={activeSection}
          onChange={(next) => {
            setActionError('');
            setSection(next);
          }}
          accessibilityLabel={strings.team.sectionsA11y}
        />
      ) : null}

      {activeSection === 'invites' ? (
        <Banner
          tone="info"
          title={strings.team.inviteHistoryNoticeTitle}
          message={strings.team.inviteHistoryNoticeMessage}
        />
      ) : null}
    </View>
  );

  const renderMembersEmpty = () => {
    if (isLoadingMembersInitial) {
      return <ListSkeleton count={4} variant="member" />;
    }
    if (membersQuery.isError && members.length === 0) {
      return (
        <EmptyState
          iconComponent={Users}
          tone="red"
          title={strings.team.rosterLoadErrorTitle}
          message={membersQuery.error instanceof Error ? membersQuery.error.message : strings.team.membersLoadFailed}
          actionLabel={strings.common.retry}
          onAction={() => void refreshAll()}
        />
      );
    }
    if (searchQuery.length > 0 && members.length > 0) {
      return (
        <EmptyState
          tone="none"
          title={strings.team.noMembersMatch}
          message={strings.team.emptyMembersMessage}
          actionLabel={strings.team.clearSearchLabel}
          onAction={() => setSearchQuery('')}
          actionVariant="outline"
        />
      );
    }
    return (
      <EmptyState
        iconComponent={Users}
        tone="green"
        title={strings.team.emptyMembersTitle}
        message={strings.team.emptyMembersMessage}
      />
    );
  };

  const renderInvitesEmpty = () => {
    if (isLoadingInvitesInitial) {
      return <ListSkeleton count={3} variant="member" />;
    }
    if (invitesQuery.isError && invites.length === 0) {
      return (
        <EmptyState
          iconComponent={Mail}
          tone="red"
          title={strings.team.invitesLoadErrorTitle}
          message={invitesQuery.error instanceof Error ? invitesQuery.error.message : strings.team.invitesLoadFailed}
          actionLabel={strings.common.retry}
          onAction={() => void invitesQuery.refetch()}
        />
      );
    }
    return (
      <EmptyState
        iconComponent={Mail}
        tone="blue"
        title={strings.team.emptyInvitesTitle}
        message={strings.team.emptyInvitesMessage}
        actionLabel={!inviteBlocked ? strings.team.inviteMemberAction : undefined}
        onAction={!inviteBlocked ? navigateToInviteStaff : undefined}
      />
    );
  };

  const refreshControl = (
    <RefreshControl
      refreshing={isManualRefreshing}
      onRefresh={() => void handleManualRefresh()}
      tintColor={theme.brand.accent}
      colors={[theme.brand.accent]}
    />
  );

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.screenContainer}>
        {activeSection === 'members' ? (
          <FlashList
            data={isLoadingMembersInitial ? [] : filteredMembers}
            keyExtractor={(item) => item.userId}
            extraData={`${user?.id || ''}:${userTimeZone}:${members.length}:${searchQuery}:${filteredMembers.length}`}
            renderItem={renderMemberItem}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={renderMembersEmpty}
            contentContainerStyle={{ ...styles.listContentContainer, paddingBottom: tabBarInset }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            refreshControl={refreshControl}
          />
        ) : (
          <FlashList
            data={isLoadingInvitesInitial ? [] : invites}
            keyExtractor={(item) => item.id}
            extraData={`${userTimeZone}:${invites.length}:${invitePendingRevoke?.id || ''}:${isOffline}`}
            renderItem={renderInviteItem}
            ItemSeparatorComponent={InviteSeparator}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={renderInvitesEmpty}
            contentContainerStyle={{ ...styles.listContentContainer, paddingBottom: tabBarInset }}
            showsVerticalScrollIndicator={false}
            refreshControl={refreshControl}
          />
        )}
      </View>

      <ConfirmModal
        visible={Boolean(invitePendingRevoke)}
        title={strings.team.revokeInviteConfirmTitle}
        message={
          invitePendingRevoke?.email
            ? `${strings.team.revokeInviteConfirmFor(invitePendingRevoke.email)} ${strings.team.revokeInviteConfirmMessage}`
            : strings.team.revokeInviteConfirmMessage
        }
        confirmLabel={strings.team.revokeInviteConfirmButton}
        cancelLabel={strings.common.cancel}
        variant="destructive"
        icon={Mail}
        isLoading={revokeMutation.isPending}
        onConfirm={() => {
          if (invitePendingRevoke) {
            revokeMutation.mutate(invitePendingRevoke.id);
          }
        }}
        onCancel={() => {
          if (!revokeMutation.isPending) {
            setInvitePendingRevoke(null);
          }
        }}
      />
    </SafeAreaView>
  );
};

const InviteSeparator: React.FC = () => <View style={styles.inviteSeparator} />;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  screenContainer: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContentContainer: {
    paddingHorizontal: layout.screenPadding,
  },
  headerBlock: {
    gap: spacing[4],
    paddingBottom: spacing[4],
  },
  flushHeader: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  flush: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  inviteButton: {
    paddingLeft: spacing[3],
    paddingRight: spacing[4],
  },
  clearSearchButton: {
    minWidth: spacing[8],
    minHeight: spacing[8],
    justifyContent: 'center',
    alignItems: 'center',
  },
  memberRow: {
    minHeight: 68,
  },
  inviteCard: {
    padding: 14,
    gap: spacing[3],
  },
  inviteSeparator: {
    height: spacing[3],
  },
  inviteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  inviteTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  inviteTarget: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  inviteMeta: {
    ...typography.meta,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
