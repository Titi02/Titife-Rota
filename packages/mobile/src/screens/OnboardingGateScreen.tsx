/**
 * Rota Mobile — Post-Auth Onboarding Gate Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.2, 12.1 & 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useState } from 'react';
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
import { Building2, Mail, ServerOff, Ticket, ArrowRight } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { Card } from '../components/ui/Card';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { useAuth } from '../context/AuthContext';
import { validateInviteToken } from '../utils/validation';
import { acceptInvite } from '../services/onboardingApi';
import { strings } from '../strings/en';

export const OnboardingGateScreen: React.FC = () => {
  const {
    user,
    logout,
    navigateTo,
    completeOnboardingTeam,
    setPendingInviteContext,
    pendingInviteToken,
  } = useAuth();
  const { theme } = useTheme();

  const [activeMode, setActiveMode] = useState<'create' | 'join'>(
    pendingInviteToken ? 'join' : 'create'
  );

  const [inviteCode, setInviteCode] = useState(pendingInviteToken || '');
  const [inviteError, setInviteError] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [unavailableNotice, setUnavailableNotice] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState('');

  const handleJoinTeam = async () => {
    if (isJoining) return;
    setInviteError('');
    setGeneralError('');
    setUnavailableNotice(null);

    const trimmed = inviteCode.trim();
    const validation = validateInviteToken(trimmed);
    if (!validation.valid) {
      setInviteError(validation.error || 'Please enter a valid invitation token');
      return;
    }

    await setPendingInviteContext(trimmed);
    setIsJoining(true);
    const result = await acceptInvite(trimmed);
    setIsJoining(false);

    if (result.success && result.data) {
      await completeOnboardingTeam(result.data.team);
      return;
    }

    if (result.error?.isEndpointUnavailable) {
      setUnavailableNotice(result.error.message);
      return;
    }

    if (result.error?.code === 'INVITE_EMAIL_MISMATCH') {
      setGeneralError(
        result.error.message ||
          'This invitation is registered to a different email address. Sign out to switch accounts.'
      );
      return;
    }

    if (result.error?.code === 'SEAT_LIMIT_REACHED') {
      setGeneralError(
        result.error.message ||
          'This workspace has reached its active plan seat limit. Ask your team Owner to increase seats.'
      );
      return;
    }

    setInviteError(
      result.error?.message ||
        'Invitation is invalid, expired, or has already been redeemed.'
    );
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
            {/* User Context & Sign Out */}
            <View style={styles.topBar}>
              <Text style={[styles.userGreeting, { color: theme.text.secondary }]}>
                Hi, {user?.displayName || user?.email || 'there'}
              </Text>
              <Pressable
                onPress={() => void logout()}
                accessibilityRole="button"
                accessibilityLabel="Sign out"
                hitSlop={{ top: 8, bottom: 8, left: 12, right: 8 }}
                style={({ pressed }) => [
                  styles.signOutBtn,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.signOutText, { color: theme.semantic.error.text }]}>
                  Sign Out
                </Text>
              </Pressable>
            </View>

            {/* Title & Introduction */}
            <View style={styles.header}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                Set Up Your Workspace
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                You do not belong to a team workspace yet. Create a new team as Owner or join using an invitation link or token.
              </Text>
            </View>

            {/* Email Verification Prompt when unverified */}
            {user && !user.emailVerified && (
              <Card
                variant="outlined"
                style={{
                  ...styles.verifyCard,
                  backgroundColor: theme.brand.subtleBg,
                  borderColor: theme.brand.subtleBorder,
                }}
              >
                <View style={styles.verifyRow}>
                  <Mail
                    size={18}
                    color={theme.brand.subtleText}
                    strokeWidth={2}
                    style={styles.verifyIcon}
                  />
                  <View style={styles.verifyTextCol}>
                    <Text style={[styles.verifyTitle, { color: theme.brand.subtleText }]}>
                      Verify Your Email Address
                    </Text>
                    <Text style={[styles.verifyBody, { color: theme.text.secondary }]}>
                      Check your inbox ({user.email}) for your verification link or open Email Verification to enter your code.
                    </Text>
                  </View>
                </View>
                <Button
                  label="Verify Email"
                  variant="outline"
                  size="sm"
                  onPress={() => navigateTo('email_verification')}
                  accessibilityLabel="Open Email Verification screen"
                  style={styles.verifyBtn}
                />
              </Card>
            )}

            {generalError ? (
              <ErrorBanner
                message={generalError}
                onDismiss={() => setGeneralError('')}
              />
            ) : null}

            {unavailableNotice ? (
              <Card
                variant="outlined"
                style={{
                  ...styles.unavailableCard,
                  backgroundColor: theme.semantic.warning.bg,
                  borderColor: theme.semantic.warning.border,
                }}
              >
                <View style={styles.unavailableRow}>
                  <ServerOff
                    size={20}
                    color={theme.semantic.warning.text}
                    strokeWidth={2}
                    style={styles.unavailableIcon}
                  />
                  <View style={styles.unavailableBodyCol}>
                    <Text
                      style={[
                        styles.unavailableTitle,
                        { color: theme.semantic.warning.text },
                      ]}
                    >
                      {strings.onboarding.endpointUnavailableTitle}
                    </Text>
                    <Text style={[styles.unavailableBody, { color: theme.text.primary }]}>
                      {unavailableNotice}
                    </Text>
                  </View>
                </View>
              </Card>
            ) : null}

            {/* Primary Option Selector */}
            <SegmentedControl<'create' | 'join'>
              value={activeMode}
              onChange={setActiveMode}
              accessibilityLabel="Onboarding path"
              options={[
                { value: 'create', label: 'Create a Team' },
                { value: 'join', label: 'Join with Invite' },
              ]}
              style={styles.tabContainer}
            />

            {activeMode === 'create' ? (
              <Card style={styles.card}>
                <View
                  style={[
                    styles.cardIconBox,
                    {
                      backgroundColor: theme.brand.subtleBg,
                      borderColor: theme.brand.subtleBorder,
                    },
                  ]}
                >
                  <Building2 size={22} color={theme.brand.accent} strokeWidth={2} />
                </View>
                <Text style={[styles.cardTitle, { color: theme.text.primary }]}>
                  Create a Team Workspace
                </Text>
                <Text style={[styles.cardSubtitle, { color: theme.text.secondary }]}>
                  Start a new Rota workspace for your restaurant, clinic, or retail team. You will manage shifts, invitations, and seats as Owner.
                </Text>

                <Button
                  label="Create a Team"
                  variant="primary"
                  size="lg"
                  rightIcon={
                    <ArrowRight
                      size={18}
                      color={theme.action.primaryText}
                      strokeWidth={2}
                    />
                  }
                  onPress={() => navigateTo('create_team')}
                  accessibilityLabel="Continue to Create a Team screen"
                  style={styles.cardSubmitButton}
                />
              </Card>
            ) : (
              <Card style={styles.card}>
                <View
                  style={[
                    styles.cardIconBox,
                    {
                      backgroundColor: theme.brand.subtleBg,
                      borderColor: theme.brand.subtleBorder,
                    },
                  ]}
                >
                  <Ticket size={22} color={theme.brand.accent} strokeWidth={2} />
                </View>
                <Text style={[styles.cardTitle, { color: theme.text.primary }]}>
                  Join with an Invitation
                </Text>
                <Text style={[styles.cardSubtitle, { color: theme.text.secondary }]}>
                  Paste the invitation token shared by your team Owner, or preview it first.
                </Text>

                <TextField
                  label="Invitation Token"
                  value={inviteCode}
                  onChangeText={(text) => {
                    setInviteCode(text);
                    if (inviteError) setInviteError('');
                    if (generalError) setGeneralError('');
                    if (unavailableNotice) setUnavailableNotice(null);
                  }}
                  placeholder="teamId.secretToken"
                  autoCapitalize="none"
                  autoCorrect={false}
                  errorText={inviteError}
                  isDisabled={isJoining}
                  accessibilityLabel="Invitation Token"
                  accessibilityHint="Enter your team invitation token"
                />

                <Button
                  label="Accept Invitation"
                  variant="primary"
                  size="lg"
                  isLoading={isJoining}
                  isDisabled={isJoining}
                  onPress={() => void handleJoinTeam()}
                  accessibilityLabel="Accept Invitation"
                  style={styles.cardSubmitButton}
                />

                <Button
                  label="Preview Invitation Details"
                  variant="outline"
                  size="md"
                  onPress={() => {
                    const trimmed = inviteCode.trim();
                    if (trimmed) {
                      void setPendingInviteContext(trimmed);
                    }
                    navigateTo('invite_landing', { token: trimmed || undefined });
                  }}
                  accessibilityLabel="Open Invitation Preview screen"
                  style={styles.previewBtn}
                />
              </Card>
            )}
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
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: spacing[12],
    marginBottom: spacing[3],
  },
  userGreeting: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  signOutBtn: {
    minHeight: spacing[12],
    minWidth: spacing[12],
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  signOutText: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  header: {
    marginBottom: spacing[4],
  },
  title: {
    ...typography.title1,
    marginBottom: spacing[1],
  },
  subtitle: {
    ...typography.body,
  },
  verifyCard: {
    marginBottom: spacing[4],
  },
  verifyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  verifyIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  verifyTextCol: {
    flex: 1,
  },
  verifyTitle: {
    ...typography.caption,
    fontWeight: '700',
    marginBottom: 2,
  },
  verifyBody: {
    ...typography.meta,
  },
  verifyBtn: {
    alignSelf: 'flex-start',
  },
  unavailableCard: {
    marginBottom: spacing[4],
  },
  unavailableRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  unavailableIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  unavailableBodyCol: {
    flex: 1,
  },
  unavailableTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  unavailableBody: {
    ...typography.meta,
  },
  tabContainer: {
    marginBottom: spacing[5],
  },
  card: {
    padding: spacing[5],
  },
  cardIconBox: {
    width: 44,
    height: 44,
    borderRadius: radii.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  cardTitle: {
    ...typography.title2,
    marginBottom: spacing[1],
  },
  cardSubtitle: {
    ...typography.body,
    marginBottom: spacing[4],
  },
  cardSubmitButton: {
    marginTop: spacing[1],
  },
  previewBtn: {
    marginTop: spacing[3],
  },
});
