/**
 * Rota Mobile — MemberDetailScreen (Stage C & D)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5 & 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Calendar,
  Info,
  Shield,
  UserMinus,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  AssignableTeamRole,
  TeamMemberSummary,
  UpcomingBlockingShift,
  fetchTeamMembers,
  formatTeamApiErrorMessage,
  getTeamDetails,
  removeTeamMember,
  updateTeamMemberRole,
} from '../services/teamApi';
import { formatShiftTimes } from '../utils/dateUtils';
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
import { StatusBadge, BadgeVariant } from '../components/ui/StatusBadge';

function getRoleBadgeVariant(role: string): BadgeVariant {
  const normalized = normalizeRole(role);
  if (normalized === 'Owner') return 'success';
  if (normalized === 'Manager') return 'brand';
  return 'neutral';
}

function toAssignableRole(role: string): AssignableTeamRole {
  return normalizeRole(role) === 'Manager' ? 'MANAGER' : 'STAFF';
}

function formatCalendarDate(iso: string, timeZone?: string): string {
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

const EDITABLE_ROLES: {
  role: AssignableTeamRole;
  title: string;
  description: string;
}[] = [
  {
    role: 'STAFF',
    title: strings.team.roleStaffLabel,
    description: strings.team.roleStaffDesc,
  },
  {
    role: 'MANAGER',
    title: strings.team.roleManagerLabel,
    description: strings.team.roleManagerDesc,
  },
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
  const [showRemoveConfirm, setShowRemoveConfirm] = useState<boolean>(false);

  const teamDetailsQuery = useQuery({
    queryKey: queryKeys.teamDetails(teamId),
    queryFn: async () => {
      if (!teamId) throw new Error('No workspace selected.');
      const res = await getTeamDetails(teamId);
      if (!res.success || !res.data) {
        throw new Error(formatTeamApiErrorMessage(res.error));
      }
      return res.data;
    },
    enabled: Boolean(teamId),
  });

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
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState ?? 'ACTIVE';
  const isWorkspaceRestricted = isTeamWriteRestricted(effectiveAccessState);

  const updateRoleMutation = useMutation({
    mutationFn: async (nextRole: AssignableTeamRole) => {
      if (!teamId || !member) {
        throw new Error('Member details are unavailable.');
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
      ]);
      showToast({
        type: 'success',
        message: `${updated.displayName} is now ${formatRoleLabel(updated.role)}.`,
      });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Unable to update role.');
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: async () => {
      if (!teamId || !member) {
        throw new Error('Member details are unavailable.');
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
      setActionError(conflictErr.message || 'Unable to remove team member.');
      setBlockingShifts(
        Array.isArray(conflictErr.upcomingShifts) ? conflictErr.upcomingShifts : []
      );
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
        <ScreenHeader
          title={strings.team.memberDetailTitle}
          subtitle={teamName}
          onBack={goBack}
        />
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
        <ScreenHeader
          title={strings.team.memberDetailTitle}
          subtitle={teamName}
          onBack={goBack}
        />
        <View style={styles.emptyWrapper}>
          <EmptyState
            icon={<Users size={28} color={theme.text.muted} strokeWidth={2} />}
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

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.screenContainer}>
        <ScreenHeader
          title={strings.team.memberDetailTitle}
          subtitle={teamName}
          onBack={goBack}
        />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {isOffline && <OfflineBanner />}

          {effectiveAccessState !== 'ACTIVE' && (
            <RestrictedBanner
              type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
              graceDay={1}
              isOwner={isViewerOwner}
              onPressAction={() => navigateTo('billing')}
              style={styles.bannerSpacer}
            />
          )}

          {Boolean(actionError) && (
            <ErrorBanner message={actionError} onDismiss={() => setActionError('')} />
          )}

          <Card variant="elevated" style={styles.profileCard}>
            <View style={styles.profileHeader}>
              <Avatar
                name={member.displayName}
                size="lg"
                variant={isTargetOwner ? 'brand' : 'neutral'}
              />
              <View style={styles.profileInfoCol}>
                <View style={styles.profileNameRow}>
                  <Text style={[styles.memberName, { color: theme.text.primary }]}>
                    {member.displayName}
                  </Text>
                  {isViewingSelf && (
                    <StatusBadge
                      label={strings.common.youBadge}
                      variant="info"
                      size="sm"
                    />
                  )}
                </View>

                <View style={styles.profileMetaRow}>
                  <StatusBadge
                    label={formatRoleLabel(member.role)}
                    variant={getRoleBadgeVariant(member.role)}
                    size="md"
                  />
                </View>

                <View style={styles.joinedRow}>
                  <Calendar size={14} color={theme.text.muted} strokeWidth={2} />
                  <Text
                    style={[
                      styles.joinedText,
                      styles.tabularNums,
                      { color: theme.text.secondary },
                    ]}
                  >
                    {strings.team.memberDetailJoinedPrefix}{' '}
                    {formatCalendarDate(member.joinedAt, userTimeZone)}
                  </Text>
                </View>
              </View>
            </View>
          </Card>

          {!isViewerOwner && (
            <Card variant="subtle" style={styles.noticeCard}>
              <View style={styles.noticeHeader}>
                <Info size={16} color={theme.text.secondary} strokeWidth={2} />
                <Text style={[styles.noticeText, { color: theme.text.secondary }]}>
                  {strings.team.memberReadOnlyNotice}
                </Text>
              </View>
            </Card>
          )}

          {isViewerOwner && (isTargetOwner || isViewingSelf) && (
            <Card variant="subtle" style={styles.noticeCard}>
              <View style={styles.noticeHeader}>
                <Shield size={16} color={theme.brand.accent} strokeWidth={2} />
                <Text style={[styles.noticeText, { color: theme.text.secondary }]}>
                  {strings.team.memberOwnerProtectedNotice}
                </Text>
              </View>
            </Card>
          )}

          {canOwnerMutate && (
            <>
              <Card variant="elevated" style={styles.sectionCard}>
                <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                  {strings.team.memberRoleSectionTitle}
                </Text>

                <View style={styles.roleGroup} accessibilityRole="radiogroup">
                  {EDITABLE_ROLES.map((option) => {
                    const checked = draftRole === option.role;
                    const disabled =
                      isOffline ||
                      isWorkspaceRestricted ||
                      updateRoleMutation.isPending ||
                      removeMemberMutation.isPending;

                    return (
                      <Pressable
                        key={option.role}
                        disabled={disabled}
                        onPress={() => {
                          setActionError('');
                          setDraftRole(option.role);
                        }}
                        accessibilityRole="radio"
                        accessibilityState={{ checked, disabled }}
                        accessibilityLabel={`${option.title}. ${option.description}`}
                        style={({ pressed }) => [
                          styles.roleOptionCard,
                          {
                            backgroundColor: checked
                              ? theme.brand.subtleBg
                              : theme.surface.inset,
                            borderColor: checked
                              ? theme.brand.accent
                              : theme.border.subtle,
                            opacity: disabled ? 0.6 : pressed ? 0.85 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.radioOuter,
                            {
                              borderColor: checked
                                ? theme.brand.accent
                                : theme.border.default,
                            },
                          ]}
                        >
                          {checked && (
                            <View
                              style={[
                                styles.radioInner,
                                { backgroundColor: theme.brand.accent },
                              ]}
                            />
                          )}
                        </View>

                        <View style={styles.roleOptionText}>
                          <Text
                            style={[
                              styles.roleOptionTitle,
                              {
                                color: checked
                                  ? theme.brand.subtleText
                                  : theme.text.primary,
                              },
                            ]}
                          >
                            {option.title}
                          </Text>
                          <Text
                            style={[
                              styles.roleOptionDesc,
                              { color: theme.text.secondary },
                            ]}
                          >
                            {option.description}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>

                <Button
                  label={strings.team.saveRoleAction}
                  variant="primary"
                  size="lg"
                  isLoading={updateRoleMutation.isPending}
                  isDisabled={
                    isOffline ||
                    isWorkspaceRestricted ||
                    !hasRoleChanged ||
                    updateRoleMutation.isPending ||
                    removeMemberMutation.isPending
                  }
                  onPress={() => updateRoleMutation.mutate(draftRole)}
                  accessibilityLabel={strings.team.saveRoleAction}
                  accessibilityHint="Saves the selected workspace role for this member"
                />
              </Card>

              {blockingShifts.length > 0 && (
                <Card
                  variant="outlined"
                  style={{
                    ...styles.conflictCard,
                    borderColor: theme.semantic.warning.border,
                    backgroundColor: theme.semantic.warning.bg,
                  }}
                >
                  <View style={styles.conflictHeader}>
                    <AlertTriangle
                      size={18}
                      color={theme.semantic.warning.text}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.conflictTitle,
                        { color: theme.semantic.warning.text },
                      ]}
                    >
                      {strings.team.blockingShiftsTitle}
                    </Text>
                  </View>

                  <Text
                    style={[
                      styles.conflictMessage,
                      { color: theme.semantic.warning.text },
                    ]}
                  >
                    {strings.team.blockingShiftsMessage}
                  </Text>

                  <View style={styles.conflictList}>
                    {blockingShifts.map((shift) => {
                      const dateLabel = formatCalendarDate(shift.startsAt, userTimeZone);
                      const times = formatShiftTimes(
                        shift.startsAt,
                        shift.endsAt,
                        userTimeZone
                      );
                      return (
                        <View
                          key={shift.id}
                          style={[
                            styles.conflictShiftRow,
                            {
                              backgroundColor: theme.surface.card,
                              borderColor: theme.semantic.warning.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.conflictShiftTitle,
                              { color: theme.text.primary },
                            ]}
                          >
                            {shift.title || 'Scheduled Shift'}
                          </Text>
                          <Text
                            style={[
                              styles.conflictShiftMeta,
                              styles.tabularNums,
                              { color: theme.text.secondary },
                            ]}
                          >
                            {dateLabel} · {times.timeRange}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  <Button
                    label={strings.team.openScheduleAction}
                    variant="outline"
                    size="md"
                    onPress={() => switchTab('schedule')}
                    accessibilityLabel={strings.team.openScheduleAction}
                  />
                </Card>
              )}

              <Card variant="outlined" style={styles.dangerCard}>
                <Text style={[styles.sectionTitle, { color: theme.semantic.error.text }]}>
                  {strings.team.removeMemberSectionTitle}
                </Text>
                <Text style={[styles.dangerDescription, { color: theme.text.secondary }]}>
                  {strings.team.removeMemberDescription}
                </Text>

                <Button
                  label={strings.team.removeMemberAction}
                  variant="destructive"
                  size="lg"
                  leftIcon={
                    <UserMinus
                      size={18}
                      color={theme.action.destructiveText}
                      strokeWidth={2}
                    />
                  }
                  isLoading={removeMemberMutation.isPending}
                  isDisabled={
                    isOffline ||
                    isWorkspaceRestricted ||
                    updateRoleMutation.isPending ||
                    removeMemberMutation.isPending
                  }
                  onPress={() => {
                    setActionError('');
                    setShowRemoveConfirm(true);
                  }}
                  accessibilityLabel={strings.team.removeMemberAction}
                  accessibilityHint="Prompts confirmation before removing this member from the team"
                />
              </Card>
            </>
          )}
        </ScrollView>
      </View>

      <ConfirmModal
        visible={showRemoveConfirm}
        title={strings.team.removeMemberConfirmTitle}
        message={`${strings.team.removeMemberConfirmMessagePrefix} ${member.displayName} from ${teamName}? They will lose workspace access immediately.`}
        confirmLabel={strings.team.removeMemberConfirmButton}
        cancelLabel={strings.common.cancel}
        variant="destructive"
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
  screenContainer: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  paddedContainer: {
    padding: spacing[4],
  },
  emptyWrapper: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing[4],
  },
  scrollContent: {
    padding: spacing[4],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  bannerSpacer: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  profileCard: {
    padding: spacing[4],
  },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[4],
  },
  profileInfoCol: {
    flex: 1,
    gap: spacing[2],
  },
  profileNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  memberName: {
    ...typography.title2,
  },
  profileMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  joinedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1] + 2,
  },
  joinedText: {
    ...typography.meta,
  },
  noticeCard: {
    padding: spacing[3],
  },
  noticeHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  noticeText: {
    ...typography.caption,
    flex: 1,
  },
  sectionCard: {
    gap: spacing[3],
  },
  sectionTitle: {
    ...typography.headline,
  },
  roleGroup: {
    gap: spacing[3],
  },
  roleOptionCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    padding: spacing[3],
    borderWidth: 1.5,
    borderRadius: radii.md,
    minHeight: spacing[12],
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  roleOptionText: {
    flex: 1,
    gap: 2,
  },
  roleOptionTitle: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  roleOptionDesc: {
    ...typography.caption,
  },
  conflictCard: {
    gap: spacing[3],
  },
  conflictHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  conflictTitle: {
    ...typography.headline,
    flex: 1,
  },
  conflictMessage: {
    ...typography.caption,
  },
  conflictList: {
    gap: spacing[2],
  },
  conflictShiftRow: {
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing[3],
    gap: 2,
  },
  conflictShiftTitle: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  conflictShiftMeta: {
    ...typography.meta,
  },
  dangerCard: {
    gap: spacing[3],
  },
  dangerDescription: {
    ...typography.caption,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
