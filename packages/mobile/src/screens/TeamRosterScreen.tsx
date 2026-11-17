/**
 * Rota Mobile — TeamRosterScreen (Stage C & D)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 5.6 & 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  Info,
  Mail,
  Link2,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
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
  getTeamDetails,
  revokeTeamInvite,
} from '../services/teamApi';
import { formatLastUpdatedLabel } from '../utils/dateUtils';
import {
  formatRoleLabel,
  isOwnerRole,
  isTeamWriteRestricted,
  normalizeRole,
} from '../utils/roles';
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
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { StatusBadge, BadgeVariant } from '../components/ui/StatusBadge';
import { TextField } from '../components/ui/TextField';

type RosterSection = 'members' | 'invites';

function getRoleBadgeVariant(role: string): BadgeVariant {
  const normalized = normalizeRole(role);
  if (normalized === 'Owner') return 'success';
  if (normalized === 'Manager') return 'brand';
  return 'neutral';
}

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
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timeZone || undefined,
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed);
  }
}

export const TeamRosterScreen: React.FC = () => {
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
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  const [section, setSection] = useState<RosterSection>('members');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [invitePendingRevoke, setInvitePendingRevoke] =
    useState<TeamInviteSummary | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string | null>(null);
  const [isManualRefreshing, setIsManualRefreshing] = useState<boolean>(false);

  const teamDetailsQuery = useQuery({
    queryKey: queryKeys.teamDetails(teamId),
    queryFn: async () => {
      if (!teamId) {
        throw new Error('No active workspace selected.');
      }
      const res = await getTeamDetails(teamId);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      setLastUpdatedIso(new Date().toISOString());
      return res.data;
    },
    enabled: Boolean(teamId),
  });

  const effectiveRole = teamDetailsQuery.data?.myRole ?? activeTeam?.role ?? 'Staff';
  const isOwner = isOwnerRole(effectiveRole);
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState ?? 'ACTIVE';
  const isWorkspaceRestricted = isTeamWriteRestricted(effectiveAccessState);

  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId),
    queryFn: async () => {
      if (!teamId) return [] as TeamMemberSummary[];
      const res = await fetchTeamMembers(teamId);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      setLastUpdatedIso(new Date().toISOString());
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
      setLastUpdatedIso(new Date().toISOString());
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
      ]);
      showToast({
        type: 'success',
        message: `${strings.team.revokeInviteSuccessTitle}: ${strings.team.revokeInviteSuccessMessage}`,
      });
    },
    onError: (err) => {
      setInvitePendingRevoke(null);
      setActionError(err instanceof Error ? err.message : 'Unable to revoke invitation.');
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

  useAppForegroundEffect(() => {
    void refreshAll();
  });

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

  const renderMemberItem = useCallback(
    ({ item: member }: { item: TeamMemberSummary }) => {
      const isSelf = member.userId === user?.id;
      const memberRoleLabel = formatRoleLabel(member.role);
      const memberRoleVariant = getRoleBadgeVariant(member.role);

      return (
        <View style={styles.listItemWrapper}>
          <Card
            variant="elevated"
            onPress={() => navigateToMember(member)}
            accessibilityLabel={`${member.displayName}, ${memberRoleLabel}${isSelf ? ', You' : ''}`}
            accessibilityHint="Opens member details"
            style={styles.rowCard}
          >
            <View style={styles.memberRowContent}>
              <Avatar
                name={member.displayName}
                size="md"
                variant={isOwnerRole(member.role) ? 'brand' : 'neutral'}
              />

              <View style={styles.memberTextCol}>
                <View style={styles.memberNameLine}>
                  <Text style={[styles.memberName, { color: theme.text.primary }]}>
                    {member.displayName}
                  </Text>
                  {isSelf && (
                    <StatusBadge
                      label={strings.common.youBadge}
                      variant="info"
                      size="sm"
                    />
                  )}
                </View>

                <View style={styles.memberMetaLine}>
                  <StatusBadge
                    label={memberRoleLabel}
                    variant={memberRoleVariant}
                    size="sm"
                  />
                  <Text
                    style={[
                      styles.memberJoinedText,
                      styles.tabularNums,
                      { color: theme.text.secondary },
                    ]}
                  >
                    {strings.team.memberDetailJoinedPrefix}{' '}
                    {formatShortCalendarDate(member.joinedAt, userTimeZone)}
                  </Text>
                </View>
              </View>

              <ChevronRight
                size={18}
                color={theme.text.muted}
                strokeWidth={2}
                style={styles.chevronIcon}
              />
            </View>
          </Card>
        </View>
      );
    },
    [
      navigateToMember,
      theme.text.muted,
      theme.text.primary,
      theme.text.secondary,
      user?.id,
      userTimeZone,
    ]
  );

  const renderInviteItem = useCallback(
    ({ item: invite }: { item: TeamInviteSummary }) => {
      const isPending = invite.status === 'PENDING';
      const isRevokingThis =
        revokeMutation.isPending && invitePendingRevoke?.id === invite.id;
      const targetDisplay = invite.email || 'Shareable Link Invite';
      const channelLabel = invite.channel === 'EMAIL' ? 'Email Invite' : 'Link Invite';

      return (
        <View style={styles.listItemWrapper}>
          <Card variant="elevated" style={styles.rowCard}>
            <View style={styles.inviteHeaderRow}>
              <View style={styles.inviteChannelWrap}>
                {invite.channel === 'EMAIL' ? (
                  <Mail size={16} color={theme.brand.accent} strokeWidth={2} />
                ) : (
                  <Link2 size={16} color={theme.text.secondary} strokeWidth={2} />
                )}
                <Text style={[styles.inviteTargetText, { color: theme.text.primary }]}>
                  {targetDisplay}
                </Text>
              </View>

              <StatusBadge
                label={invite.status}
                variant={getInviteStatusVariant(invite.status)}
                size="sm"
              />
            </View>

            <View style={styles.inviteMetaRow}>
              <StatusBadge
                label={formatRoleLabel(invite.role)}
                variant={getRoleBadgeVariant(invite.role)}
                size="sm"
              />
              <Text style={[styles.inviteMetaText, { color: theme.text.secondary }]}>
                {channelLabel}
              </Text>
              <Text
                style={[
                  styles.inviteMetaText,
                  styles.tabularNums,
                  { color: theme.text.secondary },
                ]}
              >
                Expires {formatShortCalendarDate(invite.expiresAt, userTimeZone)}
              </Text>
            </View>

            {isPending && (
              <View style={styles.inviteActionRow}>
                <Button
                  label={strings.team.revokeInviteAction}
                  variant="outline"
                  size="sm"
                  isDisabled={isOffline || isRevokingThis}
                  isLoading={isRevokingThis}
                  leftIcon={
                    <Trash2
                      size={15}
                      color={
                        isOffline ? theme.action.disabledText : theme.semantic.error.text
                      }
                      strokeWidth={2}
                    />
                  }
                  onPress={() => {
                    setActionError('');
                    setInvitePendingRevoke(invite);
                  }}
                  accessibilityLabel={`Revoke invitation for ${targetDisplay}`}
                  accessibilityHint="Cancels this invitation immediately and frees the reserved seat"
                />
              </View>
            )}
          </Card>
        </View>
      );
    },
    [
      invitePendingRevoke?.id,
      isOffline,
      revokeMutation.isPending,
      theme.action.disabledText,
      theme.brand.accent,
      theme.semantic.error.text,
      theme.text.primary,
      theme.text.secondary,
      userTimeZone,
    ]
  );

  const renderTopControls = () => {
    const details = teamDetailsQuery.data;
    const seatCounterText = details
      ? `${seatStats.seatsUsed} / ${seatStats.seatLimit} seats used`
      : teamDetailsQuery.isLoading
        ? 'Loading seat capacity...'
        : `${members.length} members loaded`;

    const seatBreakdownText = details
      ? `${details.activeSeats} active · ${details.pendingInviteCount} pending · ${seatStats.availableSeats} available`
      : '';

    return (
      <View style={styles.controlsHeader}>
        {isOffline && (
          <OfflineBanner
            lastUpdated={
              lastUpdatedIso ? formatLastUpdatedLabel(lastUpdatedIso) : undefined
            }
          />
        )}

        {!hasTopShellBanner && effectiveAccessState !== 'ACTIVE' && (
          <RestrictedBanner
            type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
            style={styles.inlineRestrictedBanner}
          />
        )}

        {Boolean(actionError) && (
          <ErrorBanner message={actionError} onDismiss={() => setActionError('')} />
        )}

        <Card variant="elevated" style={styles.seatCard}>
          <View style={styles.seatHeaderRow}>
            <Text style={[styles.seatCardTitle, { color: theme.text.primary }]}>
              {strings.team.seatUsageTitle}
            </Text>
            <View style={styles.seatBadgesWrap}>
              {details?.planTier && (
                <StatusBadge label={details.planTier} variant="brand" size="sm" />
              )}
              {seatStats.isFull && (
                <StatusBadge
                  label={strings.team.teamFullBadge}
                  variant="warning"
                  size="sm"
                />
              )}
            </View>
          </View>

          <Text
            style={[
              styles.seatCountPrimary,
              styles.tabularNums,
              { color: theme.text.primary },
            ]}
          >
            {seatCounterText}
          </Text>

          {Boolean(seatBreakdownText) && (
            <Text
              style={[
                styles.seatBreakdownText,
                styles.tabularNums,
                { color: theme.text.secondary },
              ]}
            >
              {seatBreakdownText}
            </Text>
          )}

          {isOwner ? (
            <View style={styles.ownerActionsWrap}>
              <Button
                label={strings.team.inviteMemberAction}
                variant="primary"
                size="md"
                isDisabled={isOffline || isWorkspaceRestricted || seatStats.isFull}
                leftIcon={
                  <UserPlus
                    size={18}
                    color={
                      isOffline || isWorkspaceRestricted || seatStats.isFull
                        ? theme.action.disabledText
                        : theme.action.primaryText
                    }
                    strokeWidth={2}
                  />
                }
                onPress={navigateToInviteStaff}
                accessibilityLabel={strings.team.inviteMemberAction}
                accessibilityHint="Opens the Invite Staff screen"
              />

              {(seatStats.isFull || isWorkspaceRestricted) && (
                <Button
                  label={strings.team.upgradeSeatsAction}
                  variant="outline"
                  size="md"
                  onPress={() => navigateTo('billing')}
                  accessibilityLabel={strings.team.upgradeSeatsAction}
                />
              )}

              {isWorkspaceRestricted && (
                <Text style={[styles.seatHintText, { color: theme.semantic.error.text }]}>
                  {strings.team.inviteMemberBlockedRestricted}
                </Text>
              )}

              {!isWorkspaceRestricted && seatStats.isFull && (
                <Text style={[styles.seatHintText, { color: theme.semantic.warning.text }]}>
                  {strings.team.inviteMemberBlockedFull}
                </Text>
              )}
            </View>
          ) : (
            <View
              style={[
                styles.readOnlyNoteBox,
                {
                  backgroundColor: theme.canvas.subtle,
                  borderColor: theme.border.subtle,
                },
              ]}
            >
              <Info size={16} color={theme.text.secondary} strokeWidth={2} />
              <Text style={[styles.readOnlyNoteText, { color: theme.text.secondary }]}>
                {strings.team.readOnlyRosterNotice}
              </Text>
            </View>
          )}
        </Card>

        {isOwner && (
          <View style={styles.segmentWrap}>
            <SegmentedControl<RosterSection>
              options={[
                {
                  value: 'members',
                  label: strings.team.tabMembers,
                  badgeCount: members.length,
                },
                {
                  value: 'invites',
                  label: strings.team.tabInvites,
                  badgeCount: pendingInvitesCount,
                },
              ]}
              value={activeSection}
              onChange={(next) => {
                setActionError('');
                setSection(next);
              }}
              accessibilityLabel="Team section switcher"
            />
          </View>
        )}

        {activeSection === 'members' && (
          <View style={styles.searchContainer}>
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
              style={styles.searchFieldStyle}
            />
          </View>
        )}
      </View>
    );
  };

  const renderInvitesSecurityBanner = () => (
    <Card
      variant="subtle"
      style={{
        ...styles.pausedNoticeCard,
        borderColor: theme.brand.subtleBorder,
        backgroundColor: theme.brand.subtleBg,
      }}
    >
      <View style={styles.pausedNoticeHeader}>
        <Info size={16} color={theme.brand.subtleText} strokeWidth={2} />
        <Text style={[styles.pausedNoticeTitle, { color: theme.brand.subtleText }]}>
          {strings.team.inviteHistoryNoticeTitle}
        </Text>
      </View>
      <Text style={[styles.pausedNoticeBody, { color: theme.text.secondary }]}>
        {strings.team.inviteHistoryNoticeMessage}
      </Text>
    </Card>
  );

  const renderMembersEmpty = () => {
    if (isLoadingMembersInitial) {
      return <ListSkeleton count={4} variant="member" />;
    }
    if (membersQuery.isError && members.length === 0) {
      return (
        <EmptyState
          icon={<Users size={28} color={theme.semantic.error.text} strokeWidth={2} />}
          title={strings.team.rosterLoadErrorTitle}
          message={
            membersQuery.error instanceof Error
              ? membersQuery.error.message
              : 'Unable to load workspace members.'
          }
          actionLabel={strings.common.retry}
          onAction={() => void refreshAll()}
        />
      );
    }
    return (
      <EmptyState
        icon={<Users size={28} color={theme.text.muted} strokeWidth={2} />}
        title={strings.team.emptyMembersTitle}
        message={strings.team.emptyMembersMessage}
        actionLabel={searchQuery.length > 0 ? strings.team.clearSearchLabel : undefined}
        onAction={searchQuery.length > 0 ? () => setSearchQuery('') : undefined}
        actionVariant="outline"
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
          icon={<Mail size={28} color={theme.semantic.error.text} strokeWidth={2} />}
          title={strings.team.invitesLoadErrorTitle}
          message={
            invitesQuery.error instanceof Error
              ? invitesQuery.error.message
              : 'Unable to load team invitations.'
          }
          actionLabel={strings.common.retry}
          onAction={() => void invitesQuery.refetch()}
        />
      );
    }
    return (
      <EmptyState
        icon={<Mail size={28} color={theme.text.muted} strokeWidth={2} />}
        title={strings.team.emptyInvitesTitle}
        message={strings.team.emptyInvitesMessage}
        actionLabel={
          !isOffline && !isWorkspaceRestricted && !seatStats.isFull
            ? strings.team.inviteMemberAction
            : undefined
        }
        onAction={
          !isOffline && !isWorkspaceRestricted && !seatStats.isFull
            ? navigateToInviteStaff
            : undefined
        }
      />
    );
  };

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.screenContainer}>
        <ScreenHeader
          title={strings.team.rosterTitle}
          subtitle={teamName}
          badge={
            <StatusBadge
              label={formatRoleLabel(effectiveRole)}
              variant={getRoleBadgeVariant(effectiveRole)}
              size="sm"
            />
          }
        />

        {renderTopControls()}

        <View style={styles.listFrame}>
          {activeSection === 'members' ? (
            <FlashList
              data={isLoadingMembersInitial ? [] : filteredMembers}
              keyExtractor={(item) => item.userId}
              extraData={`${user?.id || ''}:${userTimeZone}:${members.length}:${searchQuery}`}
              renderItem={renderMemberItem}
              ListEmptyComponent={renderMembersEmpty}
              contentContainerStyle={styles.listContentContainer}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              refreshControl={
                <RefreshControl
                  refreshing={isManualRefreshing}
                  onRefresh={() => void handleManualRefresh()}
                  tintColor={theme.brand.accent}
                  colors={[theme.brand.accent]}
                />
              }
            />
          ) : (
            <FlashList
              data={isLoadingInvitesInitial ? [] : invites}
              keyExtractor={(item) => item.id}
              extraData={`${userTimeZone}:${invites.length}:${invitePendingRevoke?.id || ''}:${isOffline}`}
              renderItem={renderInviteItem}
              ListHeaderComponent={renderInvitesSecurityBanner}
              ListEmptyComponent={renderInvitesEmpty}
              contentContainerStyle={styles.listContentContainer}
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={isManualRefreshing}
                  onRefresh={() => void handleManualRefresh()}
                  tintColor={theme.brand.accent}
                  colors={[theme.brand.accent]}
                />
              }
            />
          )}
        </View>
      </View>

      <ConfirmModal
        visible={Boolean(invitePendingRevoke)}
        title={strings.team.revokeInviteConfirmTitle}
        message={
          invitePendingRevoke?.email
            ? `Revoke the pending invitation for ${invitePendingRevoke.email}? ${strings.team.revokeInviteConfirmMessage}`
            : strings.team.revokeInviteConfirmMessage
        }
        confirmLabel={strings.team.revokeInviteConfirmButton}
        cancelLabel={strings.common.cancel}
        variant="destructive"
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
  controlsHeader: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  inlineRestrictedBanner: {
    marginHorizontal: 0,
    marginBottom: spacing[3],
  },
  seatCard: {
    marginBottom: spacing[3],
  },
  seatHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginBottom: spacing[1],
  },
  seatCardTitle: {
    ...typography.headline,
  },
  seatBadgesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  seatCountPrimary: {
    ...typography.title2,
    marginBottom: 2,
  },
  seatBreakdownText: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  ownerActionsWrap: {
    gap: spacing[2],
  },
  seatHintText: {
    ...typography.caption,
  },
  readOnlyNoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    padding: spacing[3],
    borderWidth: 1,
    borderRadius: radii.md,
    marginTop: spacing[1],
  },
  readOnlyNoteText: {
    ...typography.caption,
    flex: 1,
  },
  segmentWrap: {
    marginBottom: spacing[3],
  },
  searchContainer: {
    marginBottom: spacing[1],
  },
  searchFieldStyle: {
    marginBottom: spacing[2],
  },
  clearSearchButton: {
    minWidth: spacing[8],
    minHeight: spacing[8],
    justifyContent: 'center',
    alignItems: 'center',
  },
  listFrame: {
    flex: 1,
  },
  listContentContainer: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[8],
  },
  listItemWrapper: {
    marginBottom: spacing[3],
  },
  rowCard: {
    paddingVertical: spacing[3],
  },
  memberRowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: spacing[12],
  },
  memberTextCol: {
    flex: 1,
    gap: spacing[1],
  },
  memberNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  memberName: {
    ...typography.headline,
  },
  memberMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  memberJoinedText: {
    ...typography.meta,
  },
  chevronIcon: {
    flexShrink: 0,
  },
  inviteHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginBottom: spacing[2],
  },
  inviteChannelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    flex: 1,
  },
  inviteTargetText: {
    ...typography.headline,
    flexShrink: 1,
  },
  inviteMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  inviteMetaText: {
    ...typography.meta,
  },
  inviteActionRow: {
    marginTop: spacing[3],
    alignItems: 'flex-start',
  },
  pausedNoticeCard: {
    marginBottom: spacing[3],
  },
  pausedNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[1],
  },
  pausedNoticeTitle: {
    ...typography.bodyMedium,
    fontWeight: '600',
    flex: 1,
  },
  pausedNoticeBody: {
    ...typography.caption,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
