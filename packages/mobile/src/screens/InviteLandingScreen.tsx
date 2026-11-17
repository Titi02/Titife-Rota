/**
 * Rota Mobile — Invite Landing Screen (Public & Signed-In Accessible)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-017, FR-024 to FR-027, Section 12.2 & 12.3
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft, Users, ServerOff, AlertTriangle } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { useAuth } from '../context/AuthContext';
import { validateInviteToken } from '../utils/validation';
import {
  acceptInvite,
  InvitePreview,
  previewInvite,
} from '../services/onboardingApi';
import { strings } from '../strings/en';

export const InviteLandingScreen: React.FC = () => {
  const {
    user,
    isAuthenticated,
    navigateTo,
    goBack,
    logout,
    routeTokens,
    pendingInviteToken,
    setPendingInviteContext,
    completeOnboardingTeam,
  } = useAuth();
  const { theme } = useTheme();

  const initialToken = routeTokens.inviteToken || pendingInviteToken || '';
  const [inviteToken, setInviteToken] = useState(initialToken);
  const [tokenError, setTokenError] = useState('');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);

  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const loadPreview = useCallback(
    async (tokenToFetch: string) => {
      const cleaned = tokenToFetch.trim();
      const validation = validateInviteToken(cleaned);
      if (!validation.valid) {
        setTokenError(validation.error || 'Invalid invitation token');
        setPreview(null);
        return;
      }

      setTokenError('');
      setActionError(null);
      setErrorCode(null);
      setUnavailableError(null);
      setIsLoadingPreview(true);

      await setPendingInviteContext(cleaned);
      const res = await previewInvite(cleaned);
      setIsLoadingPreview(false);

      if (res.success && res.data) {
        setPreview(res.data);
        return;
      }

      setPreview(null);
      if (res.error?.isEndpointUnavailable) {
        setUnavailableError(res.error.message);
        return;
      }

      setErrorCode(res.error?.code ?? null);
      setActionError(
        res.error?.message ||
          'This invitation link is invalid, expired, or has already been used.'
      );
    },
    [setPendingInviteContext]
  );

  const lastAutoTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const incoming = routeTokens.inviteToken || pendingInviteToken;
    if (incoming && incoming !== lastAutoTokenRef.current) {
      lastAutoTokenRef.current = incoming;
      setInviteToken(incoming);
      if (validateInviteToken(incoming).valid) {
        void loadPreview(incoming);
      }
    }
  }, [routeTokens.inviteToken, pendingInviteToken, loadPreview]);

  const handleProceedToAuth = async (target: 'register' | 'signin') => {
    const cleaned = inviteToken.trim();
    if (cleaned) {
      await setPendingInviteContext(cleaned);
    }
    navigateTo(target);
  };

  const handleAcceptInvite = async () => {
    if (isAccepting) return;
    const cleaned = inviteToken.trim();
    const validation = validateInviteToken(cleaned);
    if (!validation.valid) {
      setTokenError(validation.error || 'Invalid invitation token');
      return;
    }

    setTokenError('');
    setActionError(null);
    setErrorCode(null);
    setUnavailableError(null);
    setIsAccepting(true);

    await setPendingInviteContext(cleaned);
    const result = await acceptInvite(cleaned);
    setIsAccepting(false);

    if (result.success && result.data) {
      await completeOnboardingTeam(result.data.team);
      return;
    }

    if (result.error?.isEndpointUnavailable) {
      setUnavailableError(result.error.message);
      return;
    }

    setErrorCode(result.error?.code ?? null);
    setActionError(
      result.error?.message || 'Unable to accept invitation. Please check with your team Owner.'
    );
  };

  const handleSwitchAccount = async () => {
    const cleaned = inviteToken.trim();
    await logout();
    if (cleaned) {
      await setPendingInviteContext(cleaned);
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

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {/* Navigation Back Link */}
            <Pressable
              onPress={goBack}
              accessibilityRole="button"
              accessibilityLabel="Back to previous screen"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.backButton,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronLeft size={20} color={theme.brand.accent} strokeWidth={2} />
              <Text style={[styles.backButtonText, { color: theme.brand.accent }]}>
                Back
              </Text>
            </Pressable>

            {/* Brand Icon & Header */}
            <View style={styles.header}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Users size={24} color={theme.brand.accent} strokeWidth={2} />
              </View>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                Team Invitation
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                {isAuthenticated
                  ? `Signed in as ${user?.email}. Confirm and redeem your invitation below.`
                  : 'Preview your invitation and sign in or create an account to join your team.'}
              </Text>
            </View>

            {actionError ? (
              <ErrorBanner
                message={actionError}
                onDismiss={() => setActionError(null)}
              />
            ) : null}

            {errorCode === 'INVITE_EMAIL_MISMATCH' && isAuthenticated ? (
              <Card
                variant="outlined"
                style={{
                  ...styles.mismatchCard,
                  backgroundColor: theme.semantic.warning.bg,
                  borderColor: theme.semantic.warning.border,
                }}
              >
                <View style={styles.noticeRow}>
                  <AlertTriangle
                    size={18}
                    color={theme.semantic.warning.text}
                    strokeWidth={2}
                    style={styles.noticeIcon}
                  />
                  <View style={styles.noticeTextCol}>
                    <Text style={[styles.noticeTitle, { color: theme.semantic.warning.text }]}>
                      Different Account Email Required
                    </Text>
                    <Text style={[styles.noticeBody, { color: theme.text.primary }]}>
                      Sign out and log in using the invited email address to redeem this invitation.
                    </Text>
                  </View>
                </View>
                <Button
                  label="Switch Account"
                  variant="outline"
                  size="md"
                  onPress={() => void handleSwitchAccount()}
                  accessibilityLabel="Sign out and switch account"
                />
              </Card>
            ) : null}

            {unavailableError ? (
              <Card
                variant="outlined"
                style={{
                  ...styles.unavailableCard,
                  backgroundColor: theme.semantic.warning.bg,
                  borderColor: theme.semantic.warning.border,
                }}
              >
                <View style={styles.noticeRow}>
                  <ServerOff
                    size={20}
                    color={theme.semantic.warning.text}
                    strokeWidth={2}
                    style={styles.noticeIcon}
                  />
                  <View style={styles.noticeTextCol}>
                    <Text style={[styles.noticeTitle, { color: theme.semantic.warning.text }]}>
                      {strings.onboarding.endpointUnavailableTitle}
                    </Text>
                    <Text style={[styles.noticeBody, { color: theme.text.primary }]}>
                      {unavailableError}
                    </Text>
                  </View>
                </View>
              </Card>
            ) : null}

            {isLoadingPreview ? (
              <ListSkeleton count={1} variant="shift" style={styles.skeleton} />
            ) : preview ? (
              <Card style={styles.contextCard}>
                <View style={styles.contextHeader}>
                  <Text style={[styles.contextPretitle, { color: theme.brand.accent }]}>
                    Verified Invitation
                  </Text>
                  <StatusBadge variant="brand" label={`Role: ${preview.role}`} />
                </View>

                <Text style={[styles.teamHeading, { color: theme.text.primary }]}>
                  {preview.teamName}
                </Text>
                <Text style={[styles.teamDescription, { color: theme.text.secondary }]}>
                  Collaborate on weekly shift schedules and manage coverage within this workspace.
                </Text>

                <View
                  style={[styles.divider, { backgroundColor: theme.border.subtle }]}
                />

                <View style={styles.metaRow}>
                  <Text style={[styles.metaLabel, { color: theme.text.secondary }]}>
                    Assigned Role
                  </Text>
                  <Text style={[styles.metaValue, { color: theme.text.primary }]}>
                    {preview.role}
                  </Text>
                </View>

                <View style={styles.metaRow}>
                  <Text style={[styles.metaLabel, { color: theme.text.secondary }]}>
                    Expires
                  </Text>
                  <Text style={[styles.metaValue, { color: theme.text.primary }]}>
                    {formatExpiry(preview.expiresAt)}
                  </Text>
                </View>
              </Card>
            ) : null}

            {/* Invitation Token Input */}
            <Card style={styles.codeCard}>
              <Text style={[styles.codeHeading, { color: theme.text.primary }]}>
                Invitation Token
              </Text>
              <Text style={[styles.codeSubtext, { color: theme.text.secondary }]}>
                Tokens from invitation links are preserved automatically across sign-up and sign-in.
              </Text>

              <TextField
                label="Invitation Token"
                value={inviteToken}
                onChangeText={(text) => {
                  setInviteToken(text);
                  if (tokenError) setTokenError('');
                  if (actionError) setActionError(null);
                  if (unavailableError) setUnavailableError(null);
                }}
                placeholder="teamId.inviteSecret"
                autoCapitalize="none"
                autoCorrect={false}
                errorText={tokenError}
                accessibilityLabel="Invitation Token"
              />

              <Button
                label="Check Invitation"
                variant="outline"
                size="md"
                isLoading={isLoadingPreview}
                isDisabled={isLoadingPreview || !inviteToken.trim()}
                onPress={() => void loadPreview(inviteToken)}
                accessibilityLabel="Check Invitation details"
              />
            </Card>

            {/* Action Tray */}
            <View style={styles.actionTray}>
              {isAuthenticated ? (
                <Button
                  label="Accept Invitation & Join Team"
                  variant="primary"
                  size="lg"
                  isLoading={isAccepting}
                  isDisabled={isAccepting || !inviteToken.trim()}
                  onPress={() => void handleAcceptInvite()}
                  accessibilityLabel="Accept Invitation and Join Team"
                  style={styles.primaryBtn}
                />
              ) : (
                <>
                  <Button
                    label="Create Account & Join Team"
                    variant="primary"
                    size="lg"
                    onPress={() => void handleProceedToAuth('register')}
                    accessibilityLabel="Create Account and Join Team"
                    style={styles.primaryBtn}
                  />

                  <Button
                    label="Sign In with Existing Account"
                    variant="outline"
                    size="lg"
                    onPress={() => void handleProceedToAuth('signin')}
                    accessibilityLabel="Sign In with Existing Account"
                    style={styles.secondaryBtn}
                  />
                </>
              )}

              <Text style={[styles.explanatoryNote, { color: theme.text.muted }]}>
                Your invitation token stays linked through authentication so you can confirm membership immediately afterward.
              </Text>
            </View>
          </View>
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
    flexGrow: 1,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
  },
  innerContainer: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: spacing[12],
    minWidth: spacing[12],
    paddingRight: spacing[2],
    marginLeft: -spacing[1],
    marginBottom: spacing[2],
  },
  backButtonText: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginLeft: 2,
  },
  header: {
    alignItems: 'center',
    marginBottom: spacing[5],
  },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: radii.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  title: {
    ...typography.title1,
    marginBottom: spacing[2],
    textAlign: 'center',
  },
  subtitle: {
    ...typography.body,
    textAlign: 'center',
    maxWidth: 340,
  },
  mismatchCard: {
    marginBottom: spacing[4],
  },
  unavailableCard: {
    marginBottom: spacing[4],
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  noticeIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  noticeTextCol: {
    flex: 1,
  },
  noticeTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  noticeBody: {
    ...typography.meta,
  },
  skeleton: {
    marginBottom: spacing[4],
  },
  contextCard: {
    marginBottom: spacing[4],
  },
  contextHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[2],
    gap: spacing[2],
  },
  contextPretitle: {
    ...typography.caption,
    fontWeight: '700',
  },
  teamHeading: {
    ...typography.title2,
    marginBottom: spacing[2],
  },
  teamDescription: {
    ...typography.body,
  },
  divider: {
    height: 1,
    marginVertical: spacing[4],
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing[1],
  },
  metaLabel: {
    ...typography.caption,
  },
  metaValue: {
    ...typography.caption,
    fontWeight: '600',
  },
  codeCard: {
    marginBottom: spacing[4],
  },
  codeHeading: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  codeSubtext: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  actionTray: {
    width: '100%',
    marginTop: spacing[2],
  },
  primaryBtn: {
    marginBottom: spacing[3],
  },
  secondaryBtn: {
    marginBottom: spacing[3],
  },
  explanatoryNote: {
    ...typography.meta,
    textAlign: 'center',
    paddingHorizontal: spacing[2],
  },
});
