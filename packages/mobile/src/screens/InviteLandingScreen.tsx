/**
 * Rota Mobile, Invite Landing Screen (redesign: design-reference InviteLanding)
 * States: checking (spinner), verified invitation card (signed in: accept; signed out: create
 * account or sign in, with the invite kept), invalid or expired, and manual token entry when
 * no token arrived. Preview, accept, token persistence and switch-account logic are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-017, FR-024 to FR-027, Section 12.2 & 12.3
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { BackHandler, View, Text, StyleSheet } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { AlertTriangle, ServerOff, Ticket, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Banner } from '../components/ui/Banner';
import { Spinner } from '../components/ui/Spinner';
import { getInitials } from '../components/ui/Avatar';
import { AuthScaffold, AuthFormCard, AuthOutcome } from '../components/auth/AuthScaffold';
import { formatRoleLabel } from '../utils/roles';
import { useAuth } from '../context/AuthContext';
import { extractInviteToken } from '../navigation/deepLinks';
import {
  acceptInvite,
  InvitePreview,
  previewInvite,
  TERMINAL_INVITE_ERROR_CODES,
  isTerminalInviteError,
} from '../services/onboardingApi';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';

export { TERMINAL_INVITE_ERROR_CODES, isTerminalInviteError };

export const InviteLandingScreen: React.FC = () => {
  const {
    user,
    activeTeam,
    isAuthenticated,
    navigateTo,
    goBack,
    logout,
    routeTokens,
    pendingInviteToken,
    setPendingInviteContext,
    clearRouteToken,
    completeOnboardingTeam,
  } = useAuth();
  const { theme } = useTheme();
  const isFocused = useIsFocused();

  const initialToken = routeTokens.inviteToken || pendingInviteToken || '';
  const [inviteToken, setInviteToken] = useState(initialToken);
  const [tokenError, setTokenError] = useState('');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);

  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Presentation only: true when the preview lookup itself rejected the token (expired state).
  const [previewFailed, setPreviewFailed] = useState(false);

  const handleReturnHome = useCallback(async () => {
    lastAutoTokenRef.current = null;
    clearRouteToken('inviteToken');
    try {
      await setPendingInviteContext(null);
    } catch {
      // Non-fatal storage cleanup error; still navigate safely.
    }
    useAppStore.getState().setPendingInviteFlowActive(false);
    if (!isAuthenticated) {
      navigateTo('welcome');
    } else if (activeTeam) {
      navigateTo('schedule');
    } else {
      navigateTo('onboarding');
    }
  }, [activeTeam, clearRouteToken, isAuthenticated, navigateTo, setPendingInviteContext]);

  const lastAutoTokenRef = useRef<string | null>(null);
  const previewRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      lastAutoTokenRef.current = null;
    };
  }, []);

  // Intercept Android hardware back ONLY while InviteLandingScreen is focused (P0-1),
  // so pressing hardware Back on pushed SignInScreen/RegisterScreen preserves pending invite state.
  useEffect(() => {
    if (!isFocused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      void handleReturnHome();
      return true;
    });
    return () => sub.remove();
  }, [isFocused, handleReturnHome]);

  const loadPreview = useCallback(
    async (rawInput: string) => {
      const extraction = extractInviteToken(rawInput);
      if (!extraction.valid || !extraction.token) {
        setTokenError(extraction.error || strings.inviteLanding.invalidToken);
        setPreview(null);
        setPreviewFailed(false);
        return;
      }

      const canonicalToken = extraction.token;
      const requestId = ++previewRequestIdRef.current;
      lastAutoTokenRef.current = canonicalToken;
      setInviteToken(canonicalToken);
      setTokenError('');
      setActionError(null);
      setErrorCode(null);
      setUnavailableError(null);
      setPreviewFailed(false);
      setIsLoadingPreview(true);

      try {
        const [, res] = await Promise.all([
          setPendingInviteContext(canonicalToken),
          previewInvite(canonicalToken),
        ]);

        if (!isMountedRef.current || requestId !== previewRequestIdRef.current) {
          return;
        }

        if (res.success && res.data) {
          setPreview(res.data);
          // Keep the valid invite recoverable if authentication expires mid-flow.
          useAppStore.getState().setPendingInviteFlowActive(true);
          return;
        }

        setPreview(null);
        if (res.error?.isEndpointUnavailable) {
          setUnavailableError(res.error.message);
          return;
        }

        const errCode = res.error?.code ?? null;
        const isTerminal = isTerminalInviteError(res.status, errCode);
        setErrorCode(errCode);

        // Display accurate inline validation feedback for malformed tokens instead of
        // misleadingly presenting the "Invite link expired" outcome screen (BUG-050).
        if (errCode === 'VALIDATION_ERROR' || res.status === 400) {
          setPreviewFailed(false);
          setTokenError(res.error?.message || strings.inviteLanding.invalidToken);
          clearRouteToken('inviteToken');
          await setPendingInviteContext(null).catch(() => { });
          useAppStore.getState().setPendingInviteFlowActive(false);
          return;
        }

        if (isTerminal) {
          setPreviewFailed(true);
          setActionError(
            res.error?.message || strings.inviteLanding.previewFailed
          );
          clearRouteToken('inviteToken');
          await setPendingInviteContext(null).catch(() => { });
          useAppStore.getState().setPendingInviteFlowActive(false);
        } else {
          lastAutoTokenRef.current = null;
          console.warn(
            `[INVITE_PREVIEW_ERROR] code=${errCode ?? 'UNKNOWN'} status=${res.status ?? 'none'}`
          );
          setActionError(
            res.error?.message || strings.inviteLanding.previewFailed
          );
        }
      } catch (err) {
        if (!isMountedRef.current || requestId !== previewRequestIdRef.current) {
          return;
        }
        lastAutoTokenRef.current = null;
        console.warn('[INVITE_PREVIEW_EXCEPTION] Unexpected error during invitation preview');
        setPreview(null);
        setPreviewFailed(false);
        setErrorCode('UNEXPECTED_ERROR');
        setActionError(
          err instanceof Error && err.message
            ? err.message
            : strings.inviteLanding.previewFailed
        );
      } finally {
        if (isMountedRef.current && requestId === previewRequestIdRef.current) {
          setIsLoadingPreview(false);
        }
      }
    },
    [setPendingInviteContext, clearRouteToken]
  );

  useEffect(() => {
    const incoming = routeTokens.inviteToken || pendingInviteToken;
    if (incoming && incoming !== lastAutoTokenRef.current) {
      const extraction = extractInviteToken(incoming);
      if (extraction.valid && extraction.token) {
        lastAutoTokenRef.current = extraction.token;
        setInviteToken(extraction.token);
        void loadPreview(extraction.token);
      } else {
        // Clear any previously rendered valid team preview when a malformed invite arrives (P1-7).
        lastAutoTokenRef.current = incoming;
        setPreview(null);
        setPreviewFailed(false);
        setActionError(null);
        setErrorCode(null);
        setInviteToken(incoming);
        setTokenError(extraction.error || strings.inviteLanding.invalidToken);
      }
    }
  }, [routeTokens.inviteToken, pendingInviteToken, loadPreview]);

  const handleProceedToAuth = async (target: 'register' | 'signin') => {
    const raw = inviteToken.trim();
    if (raw) {
      const extraction = extractInviteToken(raw);
      if (!extraction.valid || !extraction.token) {
        setTokenError(extraction.error || strings.inviteLanding.invalidToken);
        return;
      }
      setInviteToken(extraction.token);
      try {
        await setPendingInviteContext(extraction.token);
      } catch {
        // Proceed with navigation even if background persistence throws
      }
      useAppStore.getState().setPendingInviteFlowActive(true);
    }
    navigateTo(target);
  };

  const handleAcceptInvite = async () => {
    if (isAccepting) return;
    const extraction = extractInviteToken(inviteToken);
    if (!extraction.valid || !extraction.token) {
      setTokenError(extraction.error || strings.inviteLanding.invalidToken);
      return;
    }

    const canonicalToken = extraction.token;
    setInviteToken(canonicalToken);
    setTokenError('');
    setActionError(null);
    setErrorCode(null);
    setUnavailableError(null);
    setIsAccepting(true);

    try {
      await setPendingInviteContext(canonicalToken);
      const result = await acceptInvite(canonicalToken);

      if (!isMountedRef.current) return;

      if (result.success && result.data) {
        await completeOnboardingTeam(result.data.team);
        return;
      }

      if (result.error?.isEndpointUnavailable) {
        setUnavailableError(result.error.message);
        return;
      }

      const errCode = result.error?.code ?? null;
      setErrorCode(errCode);
      setActionError(
        result.error?.message || strings.inviteLanding.acceptFailed
      );

      if (isTerminalInviteError(result.status, errCode)) {
        await setPendingInviteContext(null).catch(() => { });
        useAppStore.getState().setPendingInviteFlowActive(false);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      console.warn('[INVITE_ACCEPT_EXCEPTION] Unexpected error during invitation acceptance');
      setErrorCode('UNEXPECTED_ERROR');
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : strings.inviteLanding.acceptFailed
      );
    } finally {
      if (isMountedRef.current) {
        setIsAccepting(false);
      }
    }
  };

  const handleSwitchAccount = async () => {
    const extraction = extractInviteToken(inviteToken);
    const canonicalToken = extraction.valid && extraction.token ? extraction.token : null;
    try {
      await logout();
      if (canonicalToken) {
        await setPendingInviteContext(canonicalToken);
        useAppStore.getState().setPendingInviteFlowActive(true);
      }
    } catch {
      // Always continue to sign in even if storage cleanup encounters an error
    }
    navigateTo('signin');
  };

  const formatExpiry = (iso: string) => {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const showMismatch = errorCode === 'INVITE_EMAIL_MISMATCH' && isAuthenticated;
  const isInvalid = previewFailed && !preview && !isLoadingPreview && !showMismatch;

  const notices = (
    <>
      {showMismatch ? (
        <Banner
          tone="warning"
          icon={AlertTriangle}
          title={strings.inviteLanding.mismatchTitle}
          message={strings.inviteLanding.mismatchBody}
          actionLabel={strings.inviteLanding.switchAccount}
          onAction={() => void handleSwitchAccount()}
          style={styles.flush}
        />
      ) : null}
      {unavailableError ? (
        <Banner
          tone="warning"
          icon={ServerOff}
          title={strings.onboarding.endpointUnavailableTitle}
          message={unavailableError}
          style={styles.flush}
        />
      ) : null}
      {actionError && !isInvalid && !showMismatch ? (
        <ErrorBanner
          message={actionError}
          actionLabel={!preview && inviteToken.trim() ? strings.common.retry : undefined}
          onAction={!preview && inviteToken.trim() ? () => void loadPreview(inviteToken) : undefined}
          onDismiss={() => setActionError(null)}
          style={styles.flush}
        />
      ) : null}
    </>
  );

  // 1. Looking up the invitation
  if (isLoadingPreview) {
    return (
      <AuthScaffold onBack={() => void handleReturnHome()} backLabel={strings.inviteLanding.backA11y}>
        <View style={styles.centerState} accessibilityRole="progressbar" accessibilityLiveRegion="polite">
          <View style={[styles.spinnerWell, { backgroundColor: theme.brand.subtleBg }]}>
            <Spinner />
          </View>
          <View style={styles.centerCopy}>
            <Text accessibilityRole="header" style={[styles.stateTitle, { color: theme.text.primary }]}>
              {strings.inviteLanding.checkingTitle}
            </Text>
            <Text style={[styles.stateBody, { color: theme.text.secondary }]}>{strings.inviteLanding.checkingBody}</Text>
          </View>
        </View>
      </AuthScaffold>
    );
  }

  // 2. Invalid, expired, already accepted, or revoked
  if (isInvalid) {
    const terminalCopy = (() => {
      switch (errorCode) {
        case 'INVITE_ALREADY_ACCEPTED':
        case 'INVITE_ALREADY_USED':
          return {
            title: strings.inviteLanding.alreadyAcceptedTitle,
            body: actionError || strings.inviteLanding.alreadyAcceptedBody,
            hint: strings.inviteLanding.alreadyAcceptedHint,
          };
        case 'INVITE_REVOKED':
          return {
            title: strings.inviteLanding.revokedTitle,
            body: actionError || strings.inviteLanding.revokedBody,
            hint: strings.inviteLanding.revokedHint,
          };
        case 'INVITE_EXPIRED':
          return {
            title: strings.inviteLanding.expiredTitle,
            body: actionError || strings.inviteLanding.expiredBody,
            hint: strings.inviteLanding.expiredHint,
          };
        default:
          return {
            title: strings.inviteLanding.unavailableTitle,
            body: actionError || strings.inviteLanding.unavailableBody,
            hint: strings.inviteLanding.unavailableHint,
          };
      }
    })();

    return (
      <AuthScaffold onBack={() => void handleReturnHome()} backLabel={strings.inviteLanding.backA11y}>
        <AuthOutcome
          tone="error"
          icon={X}
          title={terminalCopy.title}
          body={terminalCopy.body}
        >
          <View style={[styles.hint, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }]}>
            <Text style={[styles.hintText, { color: theme.text.secondary }]}>{terminalCopy.hint}</Text>
          </View>
          <Button
            label={
              !isAuthenticated
                ? strings.inviteLanding.backToWelcome
                : activeTeam
                  ? 'Return to schedule'
                  : strings.inviteLanding.returnToOnboarding
            }
            variant="primary"
            size="lg"
            onPress={() => void handleReturnHome()}
            accessibilityLabel={
              !isAuthenticated
                ? strings.inviteLanding.backToWelcome
                : activeTeam
                  ? 'Return to schedule'
                  : strings.inviteLanding.returnToOnboarding
            }
          />
          <Button
            label={strings.inviteLanding.tryAnotherToken}
            variant="ghost"
            size="md"
            onPress={() => {
              lastAutoTokenRef.current = null;
              clearRouteToken('inviteToken');
              void setPendingInviteContext(null);
              useAppStore.getState().setPendingInviteFlowActive(false);
              setTokenError('');
              setActionError(null);
              setErrorCode(null);
              setPreviewFailed(false);
              setInviteToken('');
            }}
            accessibilityLabel={strings.inviteLanding.tryAnotherToken}
            style={styles.centered}
          />
        </AuthOutcome>
      </AuthScaffold>
    );
  }

  // 3. Verified invitation
  if (preview) {
    const roleLabel = formatRoleLabel(preview.role);
    const actions = isAuthenticated ? (
      <Button
        label={strings.inviteLanding.accept}
        variant="primary"
        size="lg"
        isLoading={isAccepting}
        isDisabled={isAccepting || !inviteToken.trim()}
        onPress={() => void handleAcceptInvite()}
        accessibilityLabel={strings.inviteLanding.accept}
      />
    ) : (
      <>
        <Button
          label={strings.inviteLanding.createToAccept}
          variant="primary"
          size="lg"
          onPress={() => void handleProceedToAuth('register')}
          accessibilityLabel={strings.inviteLanding.createToAccept}
        />
        <Button
          label={strings.inviteLanding.haveAccount}
          variant="ghost"
          size="md"
          onPress={() => void handleProceedToAuth('signin')}
          accessibilityLabel={strings.inviteLanding.haveAccount}
          style={styles.centered}
        />
      </>
    );

    return (
      <AuthScaffold onBack={() => void handleReturnHome()} backLabel={strings.inviteLanding.backA11y} footer={<View style={styles.footer}>{actions}</View>}>
        <View style={styles.validStack}>
          <View style={[styles.invitedChip, { backgroundColor: theme.brand.subtleBg }]}>
            <Text style={[styles.invitedChipText, { color: theme.brand.subtleText }]}>
              {strings.inviteLanding.invitedChip}
            </Text>
          </View>

          <View
            style={[
              styles.teamCard,
              { backgroundColor: theme.surface.card, borderColor: theme.border.hairline, shadowColor: theme.shadow.card },
            ]}
          >
            <View style={[styles.teamTile, { backgroundColor: theme.brand.bright }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Text style={[styles.teamInitials, { color: theme.action.primaryText }]}>{getInitials(preview.teamName)}</Text>
            </View>
            <Text accessibilityRole="header" style={[styles.teamName, { color: theme.text.primary }]}>
              {preview.teamName}
            </Text>
            <View style={[styles.rolePill, { backgroundColor: theme.brand.subtleBg }]}>
              <Text style={[styles.rolePillText, { color: theme.action.link }]}>
                {strings.inviteLanding.invitedAs(roleLabel)}
              </Text>
            </View>
            <View style={[styles.divider, { backgroundColor: theme.border.divider }]} />
            <View style={styles.rows}>
              <View style={styles.row}>
                <Text style={[styles.rowLabel, { color: theme.text.muted }]}>{strings.inviteLanding.roleRow}</Text>
                <Text style={[styles.rowValue, { color: theme.text.primary }]}>{roleLabel}</Text>
              </View>
              <View style={styles.row}>
                <Text style={[styles.rowLabel, { color: theme.text.muted }]}>{strings.inviteLanding.expiresRow}</Text>
                <Text style={[styles.rowValue, { color: theme.text.primary }]}>{formatExpiry(preview.expiresAt)}</Text>
              </View>
              {isAuthenticated && user?.email ? (
                <Text style={[styles.signedInAs, { color: theme.text.muted }]} numberOfLines={1}>
                  {strings.inviteLanding.signedInAs(user.email)}
                </Text>
              ) : null}
            </View>
          </View>

          {!isAuthenticated ? (
            <Banner tone="info" message={strings.inviteLanding.signedOutNote} style={styles.flush} />
          ) : null}

          {notices}
        </View>
      </AuthScaffold>
    );
  }

  // 4. No token yet: enter one
  return (
    <AuthScaffold
      title={strings.inviteLanding.entryTitle}
      subtitle={strings.inviteLanding.entrySubtitle}
      onBack={() => void handleReturnHome()}
      backLabel={strings.inviteLanding.backA11y}
      icon={Ticket}
    >
      <AuthFormCard>
        {notices}
        <TextField
          label={strings.inviteLanding.tokenLabel}
          value={inviteToken}
          onChangeText={(text) => {
            setInviteToken(text);
            if (tokenError) setTokenError('');
            if (actionError) setActionError(null);
            if (unavailableError) setUnavailableError(null);
          }}
          placeholder={strings.inviteLanding.tokenPlaceholder}
          autoCapitalize="none"
          autoCorrect={false}
          helperText={strings.inviteLanding.tokenHint}
          errorText={tokenError}
          accessibilityLabel={strings.inviteLanding.tokenLabel}
        />
        <View style={styles.entryActions}>
          <Button
            label={strings.inviteLanding.checkInvitation}
            variant="primary"
            size="lg"
            isDisabled={!inviteToken.trim()}
            onPress={() => void loadPreview(inviteToken)}
            accessibilityLabel={strings.inviteLanding.checkInvitation}
          />
          {!isAuthenticated ? (
            <>
              <Button
                label={strings.inviteLanding.createToAccept}
                variant="outline"
                size="lg"
                onPress={() => void handleProceedToAuth('register')}
                accessibilityLabel={strings.inviteLanding.createToAccept}
              />
              <Button
                label={strings.inviteLanding.haveAccount}
                variant="ghost"
                size="md"
                onPress={() => void handleProceedToAuth('signin')}
                accessibilityLabel={strings.inviteLanding.haveAccount}
                style={styles.centered}
              />
            </>
          ) : null}
        </View>
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  flush: {
    marginBottom: 0,
  },
  centered: {
    alignSelf: 'center',
  },
  centerState: {
    flexGrow: 1,
    minHeight: 260,
    paddingVertical: spacing[6],
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[5],
  },
  spinnerWell: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerCopy: {
    gap: 6,
    alignItems: 'center',
  },
  stateTitle: {
    ...typography.figure,
    fontVariant: undefined,
    textAlign: 'center',
  },
  stateBody: {
    ...typography.body,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 340,
    width: '100%',
  },
  hint: {
    borderWidth: 1,
    borderRadius: radii.card,
    paddingVertical: spacing[3],
    paddingHorizontal: 14,
  },
  hintText: {
    ...typography.bodySm,
    textAlign: 'center',
  },
  validStack: {
    gap: spacing[6],
  },
  invitedChip: {
    alignSelf: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
  },
  invitedChipText: {
    ...typography.label,
  },
  teamCard: {
    borderWidth: 1,
    borderRadius: radii.hero,
    paddingTop: 28,
    paddingHorizontal: spacing[5],
    paddingBottom: 22,
    alignItems: 'center',
    gap: 14,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.07,
    shadowRadius: 28,
    elevation: 3,
  },
  teamTile: {
    width: 84,
    height: 84,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  teamInitials: {
    ...typography.figureLg,
    fontSize: 34,
    lineHeight: 40,
    fontVariant: undefined,
  },
  teamName: {
    ...typography.figureLg,
    fontVariant: undefined,
    textAlign: 'center',
  },
  rolePill: {
    borderRadius: radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  rolePillText: {
    ...typography.label,
  },
  divider: {
    alignSelf: 'stretch',
    height: 1,
    marginVertical: 4,
  },
  rows: {
    alignSelf: 'stretch',
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing[3],
  },
  rowLabel: {
    ...typography.body,
  },
  rowValue: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
    textAlign: 'right',
  },
  signedInAs: {
    ...typography.meta,
    textAlign: 'center',
    marginTop: 4,
  },
  footer: {
    alignSelf: 'stretch',
    gap: 10,
  },
  entryActions: {
    gap: spacing[3],
    marginTop: spacing[2],
  },
});
