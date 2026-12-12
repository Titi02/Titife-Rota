/**
 * Rota Mobile, Post-Auth Onboarding Gate Screen (redesign: design-reference OnboardingGate)
 * Brand header with sign out, the gradient welcome banner, a pending invitation (when one was
 * saved from an invite link), a Create a new team card, and a Join with an invite token card.
 * Accept, preview, create and sign out keep their existing behaviour.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.2, 12.1 & 12.2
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
import { Building2, ChevronRight, Mail, ServerOff, Ticket } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, layout, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { Banner } from '../components/ui/Banner';
import { HeroBanner } from '../components/ui/HeroBanner';
import { RotaLogoTile } from '../components/ui/RotaMark';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { extractInviteToken } from '../navigation/deepLinks';
import { strings } from '../strings/en';

export const OnboardingGateScreen: React.FC = () => {
  const {
    user,
    logout,
    navigateTo,
    setPendingInviteContext,
    pendingInviteToken,
  } = useAuth();
  const { theme } = useTheme();


  const [inviteCode, setInviteCode] = useState(pendingInviteToken || '');
  const [inviteError, setInviteError] = useState('');
  const [isOpeningInvite, setIsOpeningInvite] = useState(false);
  const { scrollViewRef, scrollToError } = useFormScrollToError();
  const [unavailableNotice, setUnavailableNotice] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState('');

  const handleJoinTeam = async () => {
    if (isOpeningInvite) return;
    setInviteError('');
    setGeneralError('');
    setUnavailableNotice(null);

    const extraction = extractInviteToken(inviteCode);
    if (!extraction.valid || !extraction.token) {
      const msg = extraction.error || strings.onboarding.inviteTokenInvalid;
      setInviteError(msg);
      scrollToError({ message: msg });
      return;
    }

    const canonicalToken = extraction.token;
    setInviteCode(canonicalToken);
    setIsOpeningInvite(true);
    try {
      await setPendingInviteContext(canonicalToken);
      navigateTo('invite_landing', { token: canonicalToken });
    } finally {
      setIsOpeningInvite(false);
    }
  };

  const openInvitePreview = () => {
    setInviteError('');
    setGeneralError('');
    const trimmed = inviteCode.trim();
    if (!trimmed) {
      navigateTo('invite_landing');
      return;
    }
    const extraction = extractInviteToken(trimmed);
    if (!extraction.valid || !extraction.token) {
      setInviteError(extraction.error || strings.onboarding.inviteTokenInvalid);
      return;
    }
    const canonicalToken = extraction.token;
    setInviteCode(canonicalToken);
    void setPendingInviteContext(canonicalToken);
    navigateTo('invite_landing', { token: canonicalToken });
  };

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.canvas.background }]}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.flexOne}>
        <KeyboardAvoidingView style={styles.flexOne} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.inner}>
              {/* Brand and sign out */}
              <View style={styles.header}>
                <View style={styles.brand}>
                  <RotaLogoTile size={40} accessibilityLabel={strings.welcome.logoLabel} />
                  <Text style={[styles.wordmark, { color: theme.text.primary }]}>{strings.welcome.title}</Text>
                </View>
                <Button
                  label={strings.onboarding.signOut}
                  variant="ghost"
                  size="md"
                  onPress={() => void logout()}
                  accessibilityLabel={strings.onboarding.signOut}
                />
              </View>

              <HeroBanner title={strings.onboarding.gateHeroTitle} body={strings.onboarding.gateHeroBody} />

              {user && !user.emailVerified ? (
                <Banner
                  tone="info"
                  icon={Mail}
                  title={strings.onboarding.verifyTitle}
                  message={strings.onboarding.verifyBody(user.email)}
                  actionLabel={strings.onboarding.verifyAction}
                  onAction={() => navigateTo('email_verification')}
                  style={styles.flush}
                />
              ) : null}

              {generalError ? (
                <ErrorBanner message={generalError} onDismiss={() => setGeneralError('')} style={styles.flush} />
              ) : null}

              {unavailableNotice ? (
                <Banner
                  tone="warning"
                  icon={ServerOff}
                  title={strings.onboarding.endpointUnavailableTitle}
                  message={unavailableNotice}
                  style={styles.flush}
                />
              ) : null}

              {/* Pending invitation saved from an invite link */}
              {pendingInviteToken ? (
                <View
                  accessibilityLabel={strings.onboarding.invitationsTitle}
                  style={[styles.pendingCard, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }]}
                >
                  <Text style={[styles.pendingTitle, { color: theme.text.primary }]}>
                    {strings.onboarding.invitationsTitle}
                  </Text>
                  <View style={styles.pendingRow}>
                    <View style={[styles.pendingTile, { backgroundColor: theme.brand.subtleBg }]}>
                      <Ticket size={20} color={theme.action.link} strokeWidth={1.8} />
                    </View>
                    <View style={styles.pendingText}>
                      <Text style={[styles.pendingName, { color: theme.text.primary }]}>
                        {strings.onboarding.pendingInviteTitle}
                      </Text>
                      <Text style={[styles.pendingMeta, { color: theme.text.muted }]}>
                        {strings.onboarding.pendingInviteMeta}
                      </Text>
                    </View>
                    <Button
                      label={strings.onboarding.acceptInvite}
                      variant="primary"
                      size="sm"
                      onPress={() => navigateTo('invite_landing', { token: pendingInviteToken })}
                      accessibilityLabel={strings.onboarding.acceptInviteA11y}
                    />
                  </View>
                </View>
              ) : null}

              {/* Create a team */}
              <Pressable
                onPress={() => navigateTo('create_team')}
                accessibilityRole="button"
                accessibilityLabel={`${strings.onboarding.createCardTitle}. ${strings.onboarding.createCardBody}`}
                style={({ pressed }) => [
                  styles.optionCard,
                  styles.optionRow,
                  { backgroundColor: theme.surface.card, borderColor: theme.border.control },
                  pressed && { backgroundColor: theme.surface.hover },
                ]}
              >
                <View style={[styles.optionTile, { backgroundColor: theme.brand.subtleBg }]}>
                  <Building2 size={24} color={theme.action.link} strokeWidth={1.8} />
                </View>
                <View style={styles.optionText}>
                  <Text style={[styles.optionTitle, { color: theme.text.primary }]}>{strings.onboarding.createCardTitle}</Text>
                  <Text style={[styles.optionBody, { color: theme.text.secondary }]}>{strings.onboarding.createCardBody}</Text>
                </View>
                <ChevronRight size={20} color={theme.text.placeholder} strokeWidth={2} />
              </Pressable>

              {/* Join with a token */}
              <View
                accessibilityLabel={strings.onboarding.joinCardTitle}
                style={[styles.optionCard, styles.joinCard, { backgroundColor: theme.surface.card, borderColor: theme.border.control }]}
              >
                <View style={styles.optionRow}>
                  <View style={[styles.optionTile, { backgroundColor: theme.accents.amber.bg }]}>
                    <Ticket size={24} color={theme.accents.amber.icon} strokeWidth={1.8} />
                  </View>
                  <View style={styles.optionText}>
                    <Text style={[styles.optionTitle, { color: theme.text.primary }]}>{strings.onboarding.joinCardTitle}</Text>
                    <Text style={[styles.optionBody, { color: theme.text.secondary }]}>{strings.onboarding.joinCardBody}</Text>
                  </View>
                </View>
                <View style={styles.joinRow}>
                  <TextField
                    label={strings.onboarding.inviteTokenLabel}
                    value={inviteCode}
                    onChangeText={(text) => {
                      setInviteCode(text);
                      if (inviteError) setInviteError('');
                      if (generalError) setGeneralError('');
                      if (unavailableNotice) setUnavailableNotice(null);
                    }}
                    placeholder={strings.onboarding.inviteTokenPlaceholder}
                    autoCapitalize="none"
                    autoCorrect={false}
                    errorText={inviteError}
                    isDisabled={isOpeningInvite}
                    accessibilityLabel={strings.onboarding.inviteTokenLabel}
                    accessibilityHint={strings.onboarding.inviteTokenHint}
                    style={styles.joinField}
                  />
                  <Button
                    label={strings.onboarding.joinContinue}
                    variant="primary"
                    size="md"
                    isLoading={isOpeningInvite}
                    isDisabled={isOpeningInvite}
                    onPress={() => void handleJoinTeam()}
                    accessibilityLabel={strings.onboarding.joinContinueA11y}
                    style={styles.joinButton}
                  />
                </View>
                <Button
                  label={strings.onboarding.previewInvite}
                  variant="ghost"
                  size="sm"
                  onPress={openInvitePreview}
                  accessibilityLabel={strings.onboarding.previewInvite}
                  style={styles.previewLink}
                />
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[4],
    paddingBottom: spacing[6],
  },
  inner: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    gap: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wordmark: {
    ...typography.title2,
  },
  flush: {
    marginBottom: 0,
  },
  pendingCard: {
    borderWidth: 1,
    borderRadius: radii.group,
    padding: 14,
    gap: 10,
  },
  pendingTitle: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  pendingTile: {
    width: 44,
    height: 44,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pendingName: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
  pendingMeta: {
    ...typography.meta,
  },
  optionCard: {
    borderWidth: 1,
    borderRadius: 22,
    padding: spacing[4],
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  optionTile: {
    width: 52,
    height: 52,
    borderRadius: radii.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: {
    flex: 1,
    gap: 3,
  },
  optionTitle: {
    ...typography.headline,
  },
  optionBody: {
    ...typography.bodySm,
    lineHeight: 18,
  },
  joinCard: {
    gap: 14,
  },
  joinRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing[2],
  },
  joinField: {
    flex: 1,
    width: undefined,
    marginBottom: 0,
  },
  joinButton: {
    marginBottom: 2,
  },
  previewLink: {
    alignSelf: 'center',
  },
});
