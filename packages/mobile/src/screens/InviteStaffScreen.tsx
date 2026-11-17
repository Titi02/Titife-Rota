/**
 * Rota Mobile — InviteStaffScreen (Stage C, D & E)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 8.5 & 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Link2,
  Mail,
  Share2,
  ShieldCheck,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  AssignableTeamRole,
  CreateInviteResult,
  TeamInviteChannel,
  computeSeatUtilization,
  createTeamEmailInvite,
  createTeamLinkInvite,
  getTeamDetails,
  shareCreatedInviteLink,
} from '../services/teamApi';
import { formatRoleLabel, isOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { validateEmail } from '../utils/validation';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, radii, spacing } from '../theme/spacing';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { StatusBadge } from '../components/ui/StatusBadge';
import { TextField } from '../components/ui/TextField';

function formatShortExpiry(iso: string, timeZone?: string): string {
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

const ROLE_OPTIONS: {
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

export const InviteStaffScreen: React.FC = () => {
  const { activeTeam, userTimeZone, goBack, navigateTo } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const isOwner = isOwnerRole(activeTeam?.role);

  const [inviteChannel, setInviteChannel] = useState<TeamInviteChannel>('EMAIL');
  const [selectedRole, setSelectedRole] = useState<AssignableTeamRole>('STAFF');
  const [email, setEmail] = useState<string>('');
  const [emailError, setEmailError] = useState<string>('');
  const [serverError, setServerError] = useState<string>('');
  const [lastCreatedEmailInvite, setLastCreatedEmailInvite] =
    useState<CreateInviteResult | null>(null);
  // Held strictly in component memory for immediate native Share; never persisted to storage.
  const [lastCreatedLinkInvite, setLastCreatedLinkInvite] =
    useState<CreateInviteResult | null>(null);
  const [isOpeningShareSheet, setIsOpeningShareSheet] = useState<boolean>(false);

  useEffect(() => {
    setLastCreatedEmailInvite(null);
    setLastCreatedLinkInvite(null);
    setServerError('');
    setEmailError('');
  }, [teamId]);

  useEffect(() => {
    return () => {
      setLastCreatedLinkInvite(null);
    };
  }, []);

  const teamDetailsQuery = useQuery({
    queryKey: queryKeys.teamDetails(teamId),
    queryFn: async () => {
      if (!teamId) throw new Error('No workspace selected.');
      const res = await getTeamDetails(teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to load seat availability.');
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner),
  });

  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState ?? 'ACTIVE';
  const isWorkspaceRestricted = isTeamWriteRestricted(effectiveAccessState);

  const seatStats = useMemo(
    () => computeSeatUtilization(teamDetailsQuery.data),
    [teamDetailsQuery.data]
  );

  const teamName =
    teamDetailsQuery.data?.teamName ??
    activeTeam?.teamName ??
    strings.team.rosterSubtitleFallback;

  const triggerNativeShare = useCallback(
    async (created: CreateInviteResult) => {
      setIsOpeningShareSheet(true);
      try {
        const outcome = await shareCreatedInviteLink(
          {
            teamName,
            role: created.invite.role,
            url: created.url,
            platformOS: Platform.OS,
          },
          (content, options) =>
            Share.share(
              content.url
                ? {
                    title: content.title,
                    message: content.message,
                    url: content.url,
                  }
                : {
                    title: content.title,
                    message: content.message,
                  },
              options
            )
        );

        if (outcome.error) {
          setServerError(outcome.error);
        } else if (outcome.shared) {
          showToast({
            type: 'success',
            message: strings.team.inviteLinkSharedToast,
          });
        }
      } finally {
        setIsOpeningShareSheet(false);
      }
    },
    [showToast, teamName]
  );

  const emailInviteMutation = useMutation({
    mutationFn: async (input: { email: string; role: AssignableTeamRole }) => {
      if (!teamId) {
        throw new Error('No active workspace selected.');
      }
      const res = await createTeamEmailInvite(teamId, input);
      if (!res.success || !res.data) {
        const message = res.error?.message || 'Unable to send email invitation.';
        throw Object.assign(new Error(message), {
          fieldEmailError: res.error?.fieldErrors?.email,
        });
      }
      return res.data;
    },
    onSuccess: async (created) => {
      setServerError('');
      setEmailError('');
      setEmail('');
      setLastCreatedEmailInvite(created);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamInvitesAll(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
      ]);

      showToast({
        type: 'success',
        message: `Invitation sent to ${created.invite.email || 'recipient'} as ${formatRoleLabel(created.invite.role)}.`,
      });
    },
    onError: (err: unknown) => {
      const customErr = err as { message?: string; fieldEmailError?: string };
      if (customErr.fieldEmailError) {
        setEmailError(customErr.fieldEmailError);
      }
      setServerError(customErr.message || 'Unable to create invitation.');
    },
  });

  const linkInviteMutation = useMutation({
    mutationFn: async (role: AssignableTeamRole) => {
      if (!teamId) {
        throw new Error('No active workspace selected.');
      }
      const res = await createTeamLinkInvite(teamId, role);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to create invitation link.');
      }
      return res.data;
    },
    onSuccess: async (created) => {
      setServerError('');
      setLastCreatedLinkInvite(created);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamInvitesAll(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
      ]);

      await triggerNativeShare(created);
    },
    onError: (err: unknown) => {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to create shareable invitation link.';
      setServerError(msg);
    },
  });

  const handleSubmitEmailInvite = () => {
    setServerError('');
    setLastCreatedEmailInvite(null);

    if (
      isOffline ||
      isWorkspaceRestricted ||
      seatStats.isFull ||
      emailInviteMutation.isPending ||
      linkInviteMutation.isPending
    ) {
      return;
    }

    const validation = validateEmail(email);
    if (!validation.valid) {
      setEmailError(validation.error || 'Enter a valid email address.');
      return;
    }

    setEmailError('');
    emailInviteMutation.mutate({
      email: email.trim().toLowerCase(),
      role: selectedRole,
    });
  };

  const handleCreateAndShareLink = () => {
    setServerError('');
    setLastCreatedLinkInvite(null);

    if (
      isOffline ||
      isWorkspaceRestricted ||
      seatStats.isFull ||
      linkInviteMutation.isPending ||
      emailInviteMutation.isPending
    ) {
      return;
    }

    linkInviteMutation.mutate(selectedRole);
  };

  if (!isOwner) {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.team.inviteTitle}
          subtitle={activeTeam?.teamName || strings.team.rosterSubtitleFallback}
          onBack={goBack}
        />
        <View style={styles.fallbackWrapper}>
          <EmptyState
            icon={<ShieldCheck size={28} color={theme.semantic.error.text} strokeWidth={2} />}
            title={strings.notFound.titleForbidden}
            message={strings.team.inviteOwnerOnlyMessage}
            actionLabel={strings.team.backToTeamAction}
            onAction={goBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isMutating =
    emailInviteMutation.isPending || linkInviteMutation.isPending || isOpeningShareSheet;
  const isCreationDisabled =
    isOffline || isWorkspaceRestricted || seatStats.isFull || isMutating;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.screenContainer}>
        <ScreenHeader
          title={strings.team.inviteTitle}
          subtitle={teamName}
          onBack={goBack}
        />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.flexOne}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {isOffline && <OfflineBanner />}

            {effectiveAccessState !== 'ACTIVE' && (
              <RestrictedBanner
                type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
                graceDay={1}
                isOwner
                onPressAction={() => navigateTo('billing')}
                style={styles.bannerSpacer}
              />
            )}

            <Card variant="elevated" style={styles.sectionCard}>
              <View style={styles.seatCardHeader}>
                <View style={styles.seatCardTitleWrap}>
                  <Users size={18} color={theme.brand.accent} strokeWidth={2} />
                  <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                    {strings.team.seatUsageTitle}
                  </Text>
                </View>

                {teamDetailsQuery.data?.planTier && (
                  <StatusBadge
                    label={teamDetailsQuery.data.planTier}
                    variant="brand"
                    size="sm"
                  />
                )}
              </View>

              {teamDetailsQuery.data ? (
                <>
                  <Text
                    style={[
                      styles.availableCount,
                      styles.tabularNums,
                      {
                        color: seatStats.isFull
                          ? theme.semantic.warning.text
                          : theme.text.primary,
                      },
                    ]}
                  >
                    {seatStats.availableSeats}{' '}
                    {seatStats.availableSeats === 1 ? 'seat available' : 'seats available'}
                  </Text>
                  <Text
                    style={[
                      styles.seatBreakdown,
                      styles.tabularNums,
                      { color: theme.text.secondary },
                    ]}
                  >
                    {seatStats.seatsUsed} / {seatStats.seatLimit} used (
                    {teamDetailsQuery.data.activeSeats} active ·{' '}
                    {teamDetailsQuery.data.pendingInviteCount} pending invites)
                  </Text>
                </>
              ) : (
                <Text style={[styles.seatBreakdown, { color: theme.text.secondary }]}>
                  {teamDetailsQuery.isLoading
                    ? 'Checking available plan seats...'
                    : 'Seat availability will update when online.'}
                </Text>
              )}

              {seatStats.isFull && (
                <View
                  style={[
                    styles.fullBanner,
                    {
                      backgroundColor: theme.semantic.warning.bg,
                      borderColor: theme.semantic.warning.border,
                    },
                  ]}
                >
                  <Text style={[styles.fullBannerTitle, { color: theme.semantic.warning.text }]}>
                    {strings.team.inviteSeatFullTitle}
                  </Text>
                  <Text style={[styles.fullBannerBody, { color: theme.semantic.warning.text }]}>
                    {strings.team.inviteSeatFullMessage}
                  </Text>
                  <View style={styles.fullBannerAction}>
                    <Button
                      label={strings.team.upgradeSeatsAction}
                      variant="outline"
                      size="sm"
                      onPress={() => navigateTo('billing')}
                      accessibilityLabel={strings.team.upgradeSeatsAction}
                    />
                  </View>
                </View>
              )}
            </Card>

            <Card variant="elevated" style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                {strings.team.inviteRoleSectionTitle}
              </Text>

              <View style={styles.roleGroup} accessibilityRole="radiogroup">
                {ROLE_OPTIONS.map((option) => {
                  const checked = selectedRole === option.role;
                  return (
                    <Pressable
                      key={option.role}
                      disabled={isMutating}
                      onPress={() => {
                        setSelectedRole(option.role);
                        setServerError('');
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked, disabled: isMutating }}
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
                          opacity: isMutating ? 0.6 : pressed ? 0.85 : 1,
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
            </Card>

            <SegmentedControl<TeamInviteChannel>
              options={[
                { value: 'EMAIL', label: strings.team.inviteMethodEmail },
                { value: 'LINK', label: strings.team.inviteMethodLink },
              ]}
              value={inviteChannel}
              onChange={(nextChannel) => {
                setServerError('');
                setInviteChannel(nextChannel);
              }}
              accessibilityLabel="Invitation method switcher"
            />

            {inviteChannel === 'EMAIL' ? (
              <Card variant="elevated" style={styles.sectionCard}>
                <View style={styles.channelHeaderRow}>
                  <Mail size={18} color={theme.brand.accent} strokeWidth={2} />
                  <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                    {strings.team.inviteEmailSectionTitle}
                  </Text>
                </View>

                {Boolean(serverError) && (
                  <ErrorBanner
                    message={serverError}
                    onDismiss={() => setServerError('')}
                  />
                )}

                {lastCreatedEmailInvite && (
                  <View
                    accessibilityLiveRegion="polite"
                    style={[
                      styles.successBox,
                      {
                        backgroundColor: theme.semantic.success.bg,
                        borderColor: theme.semantic.success.border,
                      },
                    ]}
                  >
                    <CheckCircle2
                      size={18}
                      color={theme.semantic.success.text}
                      strokeWidth={2}
                    />
                    <View style={styles.successBoxText}>
                      <Text
                        style={[
                          styles.successBoxTitle,
                          { color: theme.semantic.success.text },
                        ]}
                      >
                        {strings.team.inviteSuccessTitle}
                      </Text>
                      <Text
                        style={[
                          styles.successBoxBody,
                          styles.tabularNums,
                          { color: theme.semantic.success.text },
                        ]}
                      >
                        Sent to {lastCreatedEmailInvite.invite.email || 'recipient'} as{' '}
                        {formatRoleLabel(lastCreatedEmailInvite.invite.role)} · Expires{' '}
                        {formatShortExpiry(lastCreatedEmailInvite.invite.expiresAt, userTimeZone)}
                      </Text>
                    </View>
                  </View>
                )}

                <TextField
                  label={strings.team.inviteEmailLabel}
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (emailError) setEmailError('');
                    if (serverError) setServerError('');
                  }}
                  placeholder={strings.team.inviteEmailPlaceholder}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  errorText={emailError}
                  isDisabled={isMutating}
                  accessibilityLabel={strings.team.inviteEmailLabel}
                />

                <Button
                  label={strings.team.inviteEmailSubmit}
                  variant="primary"
                  size="lg"
                  isLoading={emailInviteMutation.isPending}
                  isDisabled={isCreationDisabled}
                  onPress={handleSubmitEmailInvite}
                  accessibilityLabel={strings.team.inviteEmailSubmit}
                  accessibilityHint="Creates an email invitation and reserves a team seat"
                />
              </Card>
            ) : (
              <Card variant="elevated" style={styles.sectionCard}>
                <View style={styles.channelHeaderRow}>
                  <Link2 size={18} color={theme.brand.accent} strokeWidth={2} />
                  <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                    {strings.team.inviteLinkSectionTitle}
                  </Text>
                </View>

                <Text style={[styles.linkDescription, { color: theme.text.secondary }]}>
                  {strings.team.inviteLinkDescription}
                </Text>

                {Boolean(serverError) && (
                  <ErrorBanner
                    message={serverError}
                    onDismiss={() => setServerError('')}
                  />
                )}

                {lastCreatedLinkInvite && (
                  <View
                    accessibilityLiveRegion="polite"
                    style={[
                      styles.successBox,
                      {
                        backgroundColor: theme.semantic.success.bg,
                        borderColor: theme.semantic.success.border,
                      },
                    ]}
                  >
                    <CheckCircle2
                      size={18}
                      color={theme.semantic.success.text}
                      strokeWidth={2}
                    />
                    <View style={styles.successBoxText}>
                      <Text
                        style={[
                          styles.successBoxTitle,
                          { color: theme.semantic.success.text },
                        ]}
                      >
                        {strings.team.inviteLinkCreatedTitle}
                      </Text>
                      <Text
                        style={[
                          styles.successBoxBody,
                          styles.tabularNums,
                          { color: theme.semantic.success.text },
                        ]}
                      >
                        Role: {formatRoleLabel(lastCreatedLinkInvite.invite.role)} · Expires{' '}
                        {formatShortExpiry(lastCreatedLinkInvite.invite.expiresAt, userTimeZone)}
                      </Text>
                      <Text
                        style={[
                          styles.successBoxBody,
                          { color: theme.semantic.success.text },
                        ]}
                      >
                        {strings.team.inviteLinkTransientNote}
                      </Text>
                      <View style={styles.shareAgainAction}>
                        <Button
                          label={strings.team.inviteLinkShareAgain}
                          variant="outline"
                          size="md"
                          isLoading={isOpeningShareSheet}
                          isDisabled={isOpeningShareSheet}
                          leftIcon={
                            <Share2
                              size={16}
                              color={theme.action.outlineText}
                              strokeWidth={2}
                            />
                          }
                          onPress={() => void triggerNativeShare(lastCreatedLinkInvite)}
                          accessibilityLabel={strings.team.inviteLinkShareAgain}
                          accessibilityHint="Opens the system share sheet with this invitation link"
                        />
                      </View>
                    </View>
                  </View>
                )}

                <Button
                  label={strings.team.inviteLinkSubmit}
                  variant="primary"
                  size="lg"
                  isLoading={linkInviteMutation.isPending}
                  isDisabled={isCreationDisabled}
                  leftIcon={
                    <Share2
                      size={18}
                      color={
                        isCreationDisabled
                          ? theme.action.disabledText
                          : theme.action.primaryText
                      }
                      strokeWidth={2}
                    />
                  }
                  onPress={handleCreateAndShareLink}
                  accessibilityLabel={strings.team.inviteLinkSubmit}
                  accessibilityHint="Generates a single-use link invitation and opens the share sheet"
                />
              </Card>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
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
  flexOne: {
    flex: 1,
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
  fallbackWrapper: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing[4],
  },
  sectionCard: {
    gap: spacing[2],
  },
  seatCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  seatCardTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  sectionTitle: {
    ...typography.headline,
  },
  availableCount: {
    ...typography.title2,
  },
  seatBreakdown: {
    ...typography.meta,
  },
  fullBanner: {
    marginTop: spacing[2],
    padding: spacing[3],
    borderWidth: 1,
    borderRadius: radii.md,
    gap: spacing[1],
  },
  fullBannerTitle: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  fullBannerBody: {
    ...typography.caption,
  },
  fullBannerAction: {
    marginTop: spacing[2],
    alignItems: 'flex-start',
  },
  roleGroup: {
    gap: spacing[3],
    marginTop: spacing[2],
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
  channelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[1],
  },
  linkDescription: {
    ...typography.caption,
    marginBottom: spacing[2],
  },
  successBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    padding: spacing[3],
    borderWidth: 1,
    borderRadius: radii.md,
    marginBottom: spacing[2],
  },
  successBoxText: {
    flex: 1,
    gap: 4,
  },
  successBoxTitle: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  successBoxBody: {
    ...typography.caption,
  },
  shareAgainAction: {
    marginTop: spacing[2],
    alignItems: 'flex-start',
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
