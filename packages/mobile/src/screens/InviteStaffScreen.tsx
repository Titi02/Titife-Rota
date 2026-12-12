/**
 * Rota Mobile, InviteStaffScreen (redesign: design-reference InviteStaff)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 8.5 & 12; REDESIGN_HANDOFF.md
 *
 * Mint seat card, the seat-limit notice, role cards (Manager, Staff), the Email / Share link
 * control, and either the email form (with an "Invitation sent" card after success) or the
 * single-use link flow (created link shown once, Share, transient note). Owner-only, seat-cap,
 * restricted and offline rules are unchanged. The link is held in component memory only.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Lock, Share2 } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import {
  AssignableTeamRole,
  CreateInviteResult,
  TeamInviteChannel,
  computeSeatUtilization,
  createTeamEmailInvite,
  createTeamLinkInvite,
  shareCreatedInviteLink,
} from '../services/teamApi';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
import { accessStateToBannerStatus, formatRoleLabel, isOwnerRole, shouldShowSubscriptionBanner } from '../utils/roles';
import { validateEmail } from '../utils/validation';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, layout, radii, spacing } from '../theme/spacing';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { IconTile } from '../components/ui/IconTile';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RadioCard } from '../components/ui/RadioCard';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SeatUsageIndicator } from '../components/ui/SeatUsageIndicator';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { StateScreen } from '../components/ui/StateScreen';
import { TextField } from '../components/ui/TextField';

function formatShortExpiry(iso: string, timeZone?: string): string {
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

const ROLE_OPTIONS: { role: AssignableTeamRole; title: string; description: string }[] = [
  { role: 'MANAGER', title: strings.team.roleManagerLabel, description: strings.team.roleManagerDesc },
  { role: 'STAFF', title: strings.team.roleStaffLabel, description: strings.team.roleStaffDesc },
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
  const { scrollViewRef, scrollToError } = useFormScrollToError();
  const [isKeyboardVisible, setIsKeyboardVisible] = useState<boolean>(false);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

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

  // BUG-036: single authoritative teamDetails query shared across seat indicator and write gate.
  const {
    isRestricted: isWorkspaceRestricted,
    isVerificationError,
    retryVerification,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;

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
        throw new Error(strings.team.inviteNoActiveWorkspace);
      }
      const res = await createTeamEmailInvite(teamId, input);
      if (!res.success || !res.data) {
        const message = res.error?.message || strings.team.inviteEmailFailed;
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
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId) }),
      ]);

      showToast({
        type: 'success',
        message: strings.team.inviteSentToast(
          created.invite.email || strings.team.inviteRecipientFallback,
          formatRoleLabel(created.invite.role)
        ),
      });
    },
    onError: (err: unknown) => {
      const customErr = err as { message?: string; fieldEmailError?: string };
      if (customErr.fieldEmailError) {
        setEmailError(customErr.fieldEmailError);
        setServerError('');
        scrollToError({ message: customErr.fieldEmailError });
      } else {
        const msg = customErr.message || strings.team.inviteCreateFailed;
        setServerError(msg);
        scrollToError({ message: msg });
      }
    },
  });

  const linkInviteMutation = useMutation({
    mutationFn: async (role: AssignableTeamRole) => {
      if (!teamId) {
        throw new Error(strings.team.inviteNoActiveWorkspace);
      }
      const res = await createTeamLinkInvite(teamId, role);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.team.inviteLinkFailed);
      }
      return res.data;
    },
    onSuccess: async (created) => {
      setServerError('');
      setLastCreatedLinkInvite(created);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.teamInvitesAll(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.teamDetails(teamId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId) }),
      ]);

      await triggerNativeShare(created);
    },
    onError: (err: unknown) => {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : strings.team.inviteLinkShareFailed;
      setServerError(msg);
      scrollToError({ message: msg });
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
      const msg = validation.error || strings.team.inviteEmailInvalid;
      setEmailError(msg);
      scrollToError({ message: msg });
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
          backLabel={strings.tabs.team.toLowerCase()}
        />
        <StateScreen
          tone="blue"
          icon={Lock}
          badge="solid"
          title={strings.team.inviteOwnerOnlyTitle}
          body={strings.team.inviteOwnerOnlyMessage}
          role="alert"
          primaryAction={{ label: strings.team.backToTeamAction, onPress: goBack }}
        />
      </SafeAreaView>
    );
  }

  const isMutating =
    emailInviteMutation.isPending || linkInviteMutation.isPending || isOpeningShareSheet;
  const isCreationDisabled =
    isOffline || isWorkspaceRestricted || seatStats.isFull || isMutating;
  const isEmailInputValid = email.trim().length > 0 && validateEmail(email).valid;
  const isEmailSubmitDisabled = isCreationDisabled || !isEmailInputValid;
  const details = teamDetailsQuery.data;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.team.inviteTitle}
        subtitle={teamName}
        onBack={goBack}
        backLabel={strings.tabs.team.toLowerCase()}
      />

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flexOne}>
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[
            styles.scrollContent,
            isKeyboardVisible && { paddingBottom: spacing[10] + 120 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {isOffline ? <OfflineBanner /> : null}

          {shouldShowSubscriptionBanner(effectiveAccessState) ? (
            <RestrictedBanner
              type={toRestrictedBannerType(effectiveAccessState)}
              graceDay={1}
              isOwner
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

          {details ? (
            <SeatUsageIndicator
              tone="mint"
              seatsUsed={seatStats.seatsUsed}
              seatLimit={seatStats.seatLimit}
              planTier={details.planTier}
              activeSeats={details.activeSeats}
              pendingInvites={details.pendingInviteCount}
              pendingColor="amber"
            />
          ) : (
            <Card variant="mint">
              <Text style={[styles.seatPlaceholderText, { color: theme.brand.subtleText }]}>
                {teamDetailsQuery.isLoading ? strings.team.inviteLoadingSeats : strings.team.inviteSeatsOffline}
              </Text>
            </Card>
          )}

          {seatStats.isFull ? (
            <Banner
              tone="warning"
              title={strings.team.inviteSeatFullTitle}
              message={strings.team.inviteSeatFullMessage}
            />
          ) : null}

          {/* Role */}
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]} accessibilityRole="header">
              {strings.team.inviteRoleSectionTitle}
            </Text>
            <View style={styles.roleRow} accessibilityRole="radiogroup" accessibilityLabel={strings.team.inviteRoleSectionTitle}>
              {ROLE_OPTIONS.map((option) => (
                <RadioCard
                  key={option.role}
                  title={option.title}
                  description={option.description}
                  selected={selectedRole === option.role}
                  isDisabled={isMutating}
                  onPress={() => {
                    setSelectedRole(option.role);
                    setServerError('');
                  }}
                  style={styles.roleCard}
                />
              ))}
            </View>
          </View>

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
            accessibilityLabel={strings.team.inviteMethodA11y}
          />

          {inviteChannel === 'EMAIL' ? (
            lastCreatedEmailInvite ? (
              <Card variant="outlined" radius="group" style={styles.sentCard}>
                <View accessibilityLiveRegion="polite" style={styles.sentHeader}>
                  <IconTile icon={Check} accent="green" appearance="solid" size={56} style={styles.roundTile} />
                  <Text style={[styles.sentTitle, { color: theme.text.primary }]}>{strings.team.inviteSuccessTitle}</Text>
                  <Text style={[styles.sentBody, styles.tabularNums, { color: theme.text.secondary }]}>
                    {strings.team.inviteSentLine(
                      lastCreatedEmailInvite.invite.email || strings.team.inviteRecipientFallback,
                      formatRoleLabel(lastCreatedEmailInvite.invite.role),
                      formatShortExpiry(lastCreatedEmailInvite.invite.expiresAt, userTimeZone)
                    )}
                  </Text>
                </View>
                <View style={styles.sentActions}>
                  <Button
                    label={strings.team.inviteAnother}
                    variant="outline"
                    size="md"
                    onPress={() => setLastCreatedEmailInvite(null)}
                    accessibilityLabel={strings.team.inviteAnother}
                    style={styles.flexButton}
                  />
                  <Button
                    label={strings.team.backToTeamAction}
                    variant="primary"
                    size="md"
                    onPress={goBack}
                    accessibilityLabel={strings.team.backToTeamAction}
                    style={styles.flexButton}
                  />
                </View>
              </Card>
            ) : (
              <Card variant="outlined" radius="group" style={styles.formCard}>
                {serverError ? <ErrorBanner message={serverError} onDismiss={() => setServerError('')} /> : null}
                <TextField
                  label={strings.team.inviteEmailLabel}
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (emailError) setEmailError('');
                    if (serverError) setServerError('');
                  }}
                  onFocus={() => {
                    setTimeout(() => {
                      scrollViewRef.current?.scrollToEnd({ animated: true });
                    }, 100);
                  }}
                  placeholder={strings.team.inviteEmailPlaceholder}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  errorText={emailError}
                  isDisabled={isMutating || seatStats.isFull}
                  accessibilityLabel={strings.team.inviteEmailLabel}
                />
                <Button
                  label={strings.team.inviteEmailSubmit}
                  variant="primary"
                  size="lg"
                  isLoading={emailInviteMutation.isPending}
                  isDisabled={isEmailSubmitDisabled}
                  onPress={handleSubmitEmailInvite}
                  accessibilityLabel={strings.team.inviteEmailSubmit}
                  accessibilityHint={strings.team.inviteEmailHint}
                />
              </Card>
            )
          ) : (
            <Card variant="outlined" radius="group" style={styles.formCard}>
              {serverError ? <ErrorBanner message={serverError} onDismiss={() => setServerError('')} /> : null}

              {lastCreatedLinkInvite ? (
                <View accessibilityLiveRegion="polite" style={styles.section}>
                  <View style={styles.linkTitleRow}>
                    <CheckCircle2 size={20} color={theme.brand.bright} strokeWidth={2.4} />
                    <Text style={[styles.cardTitle, { color: theme.text.primary }]}>
                      {strings.team.inviteLinkCreatedTitle}
                    </Text>
                  </View>
                  <View
                    accessibilityLabel={strings.team.inviteLinkA11y}
                    style={[styles.linkBox, { backgroundColor: theme.canvas.background, borderColor: theme.border.dashed }]}
                  >
                    <Text selectable style={[styles.linkText, { color: theme.brand.subtleText }]}>
                      {lastCreatedLinkInvite.url}
                    </Text>
                  </View>
                  <Text style={[styles.meta, styles.tabularNums, { color: theme.text.muted }]}>
                    {strings.team.inviteLinkMeta(
                      formatRoleLabel(lastCreatedLinkInvite.invite.role),
                      formatShortExpiry(lastCreatedLinkInvite.invite.expiresAt, userTimeZone)
                    )}
                  </Text>
                  <Button
                    label={strings.team.inviteLinkShareAgain}
                    variant="primary"
                    size="lg"
                    isLoading={isOpeningShareSheet}
                    isDisabled={isOpeningShareSheet}
                    leftIcon={<Share2 size={18} color={theme.action.primaryText} strokeWidth={2} />}
                    onPress={() => void triggerNativeShare(lastCreatedLinkInvite)}
                    accessibilityLabel={strings.team.inviteLinkShareAgain}
                    accessibilityHint={strings.team.inviteShareHint}
                  />
                  <Text style={[styles.meta, { color: theme.text.muted }]}>{strings.team.inviteLinkTransientNote}</Text>
                </View>
              ) : (
                <View style={styles.section}>
                  <Text style={[styles.cardTitle, { color: theme.text.primary }]}>{strings.team.inviteLinkSectionTitle}</Text>
                  <Text style={[styles.body, { color: theme.text.secondary }]}>{strings.team.inviteLinkDescription}</Text>
                </View>
              )}

              <Button
                label={strings.team.inviteLinkSubmit}
                variant={lastCreatedLinkInvite ? 'outline' : 'primary'}
                size="lg"
                isLoading={linkInviteMutation.isPending}
                isDisabled={isCreationDisabled}
                leftIcon={
                  lastCreatedLinkInvite ? undefined : (
                    <Share2 size={18} color={theme.action.primaryText} strokeWidth={2} />
                  )
                }
                onPress={handleCreateAndShareLink}
                accessibilityLabel={strings.team.inviteLinkSubmit}
              />
            </Card>
          )}

          {seatStats.isFull ? (
            <Button
              label={strings.team.inviteUpgradeSeatsAction}
              variant="primary"
              size="lg"
              onPress={() => navigateTo('plan_picker')}
              accessibilityLabel={strings.team.inviteUpgradeSeatsAction}
              accessibilityHint={strings.team.inviteUpgradeSeatsHint}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  flush: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  seatPlaceholderText: {
    ...typography.bodySm,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    ...typography.cardTitle,
    fontSize: 14,
    fontWeight: '700',
  },
  roleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  roleCard: {
    flex: 1,
  },
  formCard: {
    gap: 14,
  },
  sentCard: {
    gap: spacing[4],
    paddingVertical: spacing[5],
  },
  sentHeader: {
    alignItems: 'center',
    gap: 10,
  },
  roundTile: {
    borderRadius: radii.pill,
  },
  sentTitle: {
    ...typography.title3,
    textAlign: 'center',
  },
  sentBody: {
    ...typography.bodySm,
    textAlign: 'center',
  },
  sentActions: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  flexButton: {
    flex: 1,
  },
  linkTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  cardTitle: {
    ...typography.cardTitle,
    fontWeight: '700',
  },
  body: {
    ...typography.bodySm,
  },
  linkBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radii.field,
    padding: spacing[3],
  },
  linkText: {
    ...typography.bodySm,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  meta: {
    ...typography.meta,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
