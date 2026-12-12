/**
 * Rota Mobile, MemberDetailScreen (redesign: design-reference MemberDetail)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5 & 12; REDESIGN_HANDOFF.md
 *
 * Mint profile card (avatar, name, role and Active pills), the Joined detail, the Owner-only role
 * control (Manager / Staff with a Save role action), blocking-shift guidance after a refused
 * removal, and "Remove from workspace" with a confirm sheet. Queries, mutations and role rules
 * are unchanged.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Calendar, Shield, UserMinus, Users } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  AssignableTeamRole,
  TeamMemberSummary,
  UpcomingBlockingShift,
  fetchTeamMembers,
  formatTeamApiErrorMessage,
  removeTeamMember,
  updateTeamMemberRole,
} from '../services/teamApi';
import { formatShiftTimes } from '../utils/dateUtils';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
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
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { InfoRow } from '../components/ui/InfoRow';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { HeroPill, ProfileSummaryCard } from '../components/ui/ProfileSummaryCard';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { StatusBadge } from '../components/ui/StatusBadge';

function toAssignableRole(role: string): AssignableTeamRole {
  return normalizeRole(role) === 'Manager' ? 'MANAGER' : 'STAFF';
}

function formatCalendarDate(iso: string, timeZone?: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '--';
  try {
    return getCachedDateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: timeZone || undefined,
    }).format(parsed);
  } catch {
    return getCachedDateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(parsed);
  }
}

/** Assignable roles only: the Owner role cannot be granted from this screen. */
const EDITABLE_ROLES: { role: AssignableTeamRole; title: string; description: string }[] = [
  { role: 'MANAGER', title: strings.team.roleManagerLabel, description: strings.team.roleManagerDesc },
  { role: 'STAFF', title: strings.team.roleStaffLabel, description: strings.team.roleStaffDesc },
];

export const MemberDetailScreen: React.FC = () => {
  const {
    activeTeam,
    user,
    userTimeZone,
    selectedMember,
    routeTokens,
    goBack,
    navigateTo,
    switchTab,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const targetUserId = routeTokens.memberId ?? selectedMember?.userId ?? '';

  const [draftRole, setDraftRole] = useState<AssignableTeamRole>('STAFF');
  const [actionError, setActionError] = useState<string>('');
  const [blockingShifts, setBlockingShifts] = useState<UpcomingBlockingShift[]>([]);
  const { scrollViewRef, scrollToError } = useFormScrollToError();
  const [showRemoveConfirm, setShowRemoveConfirm] = useState<boolean>(false);

  // BUG-036: single authoritative teamDetails query shared across role display and write gate.
  const {
    isRestricted: isWorkspaceRestricted,
    isVerificationError,
    retryVerification,
    teamDetailsQuery,
  } = useTeamWriteAccess();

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

  const member = useMemo<TeamMemberSummary | null>(() => {
    if (!targetUserId) return null;
    const fromQuery = membersQuery.data?.find((m) => m.userId === targetUserId);
    if (fromQuery) return fromQuery;
    if (selectedMember && selectedMember.userId === targetUserId) {
      return selectedMember;
    }
    return null;
  }, [membersQuery.data, selectedMember, targetUserId]);

  useEffect(() => {
    if (member && !isOwnerRole(member.role)) {
      setDraftRole(toAssignableRole(member.role));
    }
  }, [member]);

  const effectiveViewerRole = teamDetailsQuery.data?.myRole ?? activeTeam?.role ?? 'Staff';
  const isViewerOwner = isOwnerRole(effectiveViewerRole);
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;

  const updateRoleMutation = useMutation({
    mutationFn: async (nextRole: AssignableTeamRole) => {
      if (!teamId || !member) {
        throw new Error(strings.team.memberUnavailable);
      }
      const res = await updateTeamMemberRole(teamId, member.userId, nextRole);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      return res.data;
    },
    onSuccess: async (updated) => {
      setActionError('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamMembers(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
        queryClient.invalidateQueries({ queryKey: ['shifts', teamId] }),
        queryClient.invalidateQueries({ queryKey: ['upcomingShifts', teamId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId) }),
      ]);
      showToast({
        type: 'success',
        message: strings.team.roleUpdatedToast(updated.displayName, formatRoleLabel(updated.role)),
      });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : strings.team.roleUpdateFailed);
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: async () => {
      if (!teamId || !member) {
        throw new Error(strings.team.memberUnavailable);
      }
      const res = await removeTeamMember(teamId, member.userId);
      if (!res.success) {
        throw Object.assign(new Error(formatTeamApiErrorMessage(res.error)), {
          upcomingShifts: res.upcomingShifts ?? [],
        });
      }
      return member;
    },
    onSuccess: async (removedMember) => {
      setShowRemoveConfirm(false);
      setActionError('');
      setBlockingShifts([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamMembers(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
        queryClient.invalidateQueries({ queryKey: ['shifts', teamId] }),
        queryClient.invalidateQueries({ queryKey: ['upcomingShifts', teamId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId) }),
      ]);
      showToast({
        type: 'success',
        message: `${removedMember.displayName} ${strings.team.removeMemberSuccessMessageSuffix}`,
      });
      goBack();
    },
    onError: (err: unknown) => {
      setShowRemoveConfirm(false);
      const conflictErr = err as {
        message?: string;
        upcomingShifts?: UpcomingBlockingShift[];
      };
      const upcoming = Array.isArray(conflictErr.upcomingShifts)
        ? conflictErr.upcomingShifts
        : [];
      if (upcoming.length > 0) {
        // Consolidate duplicate feedback: show only the actionable amber upcoming-shifts
        // warning card instead of duplicating it with a red ErrorBanner.
        setActionError('');
        setBlockingShifts(upcoming);
        scrollToError({ message: strings.team.blockingShiftsTitle });
      } else {
        const msg = conflictErr.message || strings.team.removeFailed;
        setBlockingShifts([]);
        setActionError(msg);
        scrollToError({ message: msg });
      }
    },
  });

  const teamName =
    teamDetailsQuery.data?.teamName ??
    activeTeam?.teamName ??
    strings.team.rosterSubtitleFallback;

  if (membersQuery.isLoading && !member) {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader title={strings.team.memberDetailTitle} subtitle={teamName} onBack={goBack} />
        <View style={styles.paddedContainer}>
          <ListSkeleton count={2} variant="member" />
        </View>
      </SafeAreaView>
    );
  }

  if (!member) {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader title={strings.team.memberDetailTitle} subtitle={teamName} onBack={goBack} />
        <View style={styles.emptyWrapper}>
          <EmptyState
            iconComponent={Users}
            tone="amber"
            variant="plain"
            title={strings.team.memberNotFoundTitle}
            message={strings.team.memberNotFoundMessage}
            actionLabel={strings.team.backToTeamAction}
            onAction={goBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isTargetOwner = isOwnerRole(member.role);
  const isViewingSelf = Boolean(user?.id && user.id === member.userId);
  const canOwnerMutate = isViewerOwner && !isTargetOwner && !isViewingSelf;
  const currentAssignableRole = toAssignableRole(member.role);
  const hasRoleChanged = draftRole !== currentAssignableRole;

  const mutationBusy = updateRoleMutation.isPending || removeMemberMutation.isPending;
  const controlsDisabled = isOffline || isWorkspaceRestricted || mutationBusy;
  const draftRoleDescription = EDITABLE_ROLES.find((r) => r.role === draftRole)?.description ?? '';

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.team.memberDetailTitle}
        subtitle={teamName}
        onBack={goBack}
        backLabel={strings.tabs.team.toLowerCase()}
      />

      <ScrollView ref={scrollViewRef} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {isOffline ? <OfflineBanner /> : null}

        {shouldShowSubscriptionBanner(effectiveAccessState) ? (
          <RestrictedBanner
            type={toRestrictedBannerType(effectiveAccessState)}
            graceDay={1}
            isOwner={isViewerOwner}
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

        {actionError ? <ErrorBanner message={actionError} onDismiss={() => setActionError('')} /> : null}

        <ProfileSummaryCard
          name={member.displayName}
          roleLabel={formatRoleLabel(member.role)}
          roleTone={isTargetOwner ? 'owner' : 'plain'}
          avatarSize="xxl"
        >
          <HeroPill label={strings.team.memberActive} showDot />
          {isViewingSelf ? <StatusBadge label={strings.common.youBadge} accent="blue" /> : null}
        </ProfileSummaryCard>

        <Card variant="outlined" style={styles.detailsCard}>
          <InfoRow
            icon={Calendar}
            label={strings.team.memberJoinedLabel}
            value={formatCalendarDate(member.joinedAt, userTimeZone)}
            valueStyle={styles.tabularNums}
          />
        </Card>

        {!isViewerOwner ? (
          <Banner tone="neutral" message={strings.team.memberReadOnlyNotice} isAnnounced={false} />
        ) : null}

        {isViewerOwner && (isTargetOwner || isViewingSelf) ? (
          <Banner tone="info" icon={Shield} message={strings.team.memberOwnerProtectedNotice} />
        ) : null}

        {canOwnerMutate ? (
          <>
            <View style={styles.roleSection}>
              <Text style={[styles.fieldLabel, { color: theme.text.strong }]}>{strings.team.memberRoleLabel}</Text>
              <SegmentedControl<AssignableTeamRole>
                options={EDITABLE_ROLES.map((r) => ({ value: r.role, label: r.title }))}
                value={draftRole}
                onChange={(next) => {
                  setActionError('');
                  setDraftRole(next);
                }}
                semantics="radio"
                isDisabled={controlsDisabled}
                accessibilityLabel={strings.team.memberRoleA11y}
              />
              <Text style={[styles.roleDescription, { color: theme.text.secondary }]}>{draftRoleDescription}</Text>
              <Text style={[styles.roleHint, { color: theme.text.muted }]}>{strings.team.memberRoleOwnerHint}</Text>
              <Button
                label={strings.team.saveRoleAction}
                variant="primary"
                size="lg"
                isLoading={updateRoleMutation.isPending}
                isDisabled={controlsDisabled || !hasRoleChanged}
                onPress={() => updateRoleMutation.mutate(draftRole)}
                accessibilityLabel={strings.team.saveRoleAction}
                accessibilityHint={strings.team.saveRoleHint}
              />
            </View>

            {blockingShifts.length > 0 ? (
              <View style={styles.blockingSection}>
                <Banner
                  tone="warning"
                  icon={AlertTriangle}
                  title={strings.team.blockingShiftsTitle}
                  message={strings.team.blockingShiftsMessage}
                  actionLabel={strings.team.openScheduleAction}
                  onAction={() => switchTab('schedule')}
                />
                <Card variant="outlined" style={styles.detailsCard}>
                  {blockingShifts.map((shift, index) => {
                    const times = formatShiftTimes(shift.startsAt, shift.endsAt, userTimeZone);
                    return (
                      <InfoRow
                        key={shift.id}
                        icon={Calendar}
                        label={strings.team.blockingShiftMeta(
                          formatCalendarDate(shift.startsAt, userTimeZone),
                          times.timeRange
                        )}
                        value={shift.title || strings.team.blockingShiftFallback}
                        showDivider={index < blockingShifts.length - 1}
                      />
                    );
                  })}
                </Card>
              </View>
            ) : null}

            <Text style={[styles.removeDescription, { color: theme.text.muted }]}>
              {strings.team.removeMemberDescription}
            </Text>
            <Button
              label={strings.team.removeMemberAction}
              variant="dangerOutline"
              size="lg"
              leftIcon={<UserMinus size={18} color={theme.semantic.error.text} strokeWidth={2} />}
              isLoading={removeMemberMutation.isPending}
              isDisabled={controlsDisabled}
              onPress={() => {
                setActionError('');
                setShowRemoveConfirm(true);
              }}
              accessibilityLabel={strings.team.removeMemberAction}
              accessibilityHint={strings.team.removeHint}
            />
          </>
        ) : null}
      </ScrollView>

      <ConfirmModal
        visible={showRemoveConfirm}
        title={strings.team.removeConfirmTitleFor(member.displayName)}
        message={strings.team.removeConfirmMessage(member.displayName, teamName)}
        confirmLabel={strings.team.removeMemberConfirmButton}
        cancelLabel={strings.common.cancel}
        variant="destructive"
        icon={UserMinus}
        isLoading={removeMemberMutation.isPending}
        onConfirm={() => removeMemberMutation.mutate()}
        onCancel={() => {
          if (!removeMemberMutation.isPending) {
            setShowRemoveConfirm(false);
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
  paddedContainer: {
    padding: layout.screenPadding,
  },
  emptyWrapper: {
    flex: 1,
    justifyContent: 'center',
    padding: layout.screenPadding,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[10],
    gap: 14,
  },
  flush: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  detailsCard: {
    paddingVertical: spacing[1],
    paddingHorizontal: 14,
  },
  roleSection: {
    gap: spacing[2],
  },
  fieldLabel: {
    ...typography.label,
  },
  roleDescription: {
    ...typography.bodySm,
  },
  roleHint: {
    ...typography.meta,
    marginBottom: spacing[2],
  },
  blockingSection: {
    gap: spacing[2],
  },
  removeDescription: {
    ...typography.meta,
    marginTop: spacing[2],
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
