/**
 * Rota Mobile — Dedicated Create Team Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-018, FR-019, Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Building2, ServerOff, Info } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import {
  isFieldEmpty,
  MAX_TEAM_NAME_LENGTH,
  validateTeamCreation,
} from '../utils/validation';
import { createTeam } from '../services/onboardingApi';
import { strings } from '../strings/en';

export const CreateTeamScreen: React.FC = () => {
  const { completeOnboardingTeam, goBack, navigateTo } = useAuth();
  const { theme } = useTheme();

  const [teamName, setTeamName] = useState('');
  const [nameError, setNameError] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleBack = () => {
    goBack();
  };

  const handleNameChange = (text: string) => {
    setTeamName(text);
    if (nameError) setNameError('');
    if (serverError) setServerError(null);
    if (unavailableError) setUnavailableError(null);
  };

  const handleNameBlur = () => {
    if (teamName.length > 0) {
      const check = validateTeamCreation(teamName);
      if (!check.valid) {
        setNameError(check.error || '');
      }
    }
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    setNameError('');
    setServerError(null);
    setUnavailableError(null);

    const validation = validateTeamCreation(teamName);
    if (!validation.valid) {
      setNameError(validation.error || 'Team workspace name is invalid');
      return;
    }

    setIsSubmitting(true);
    const result = await createTeam(teamName);
    setIsSubmitting(false);

    if (result.success && result.data) {
      await completeOnboardingTeam(result.data.team);
      return;
    }

    if (result.error?.isEndpointUnavailable) {
      setUnavailableError(result.error.message);
      return;
    }

    if (result.error?.fieldErrors?.name) {
      setNameError(result.error.fieldErrors.name);
      return;
    }

    setServerError(
      result.error?.message || 'Unable to create team workspace. Please try again.'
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
        <ScreenHeader
          title={strings.onboarding.createTeamTitle}
          onBack={handleBack}
          backLabel={strings.common.back}
        />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {/* Header Icon & Title */}
            <View style={styles.heroHeader}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Building2 size={24} color={theme.brand.accent} strokeWidth={2} />
              </View>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                {strings.onboarding.createTeamTitle}
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                {strings.onboarding.createTeamSubtitle}
              </Text>
            </View>

            {serverError ? (
              <ErrorBanner
                message={serverError}
                onDismiss={() => setServerError(null)}
              />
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
                    <Text
                      style={[styles.unavailableBody, { color: theme.text.primary }]}
                    >
                      {unavailableError}
                    </Text>
                  </View>
                </View>
              </Card>
            ) : null}

            <Card style={styles.formCard}>
              <TextField
                label={strings.onboarding.teamNameLabel}
                value={teamName}
                onChangeText={handleNameChange}
                onBlur={handleNameBlur}
                placeholder={strings.onboarding.teamNamePlaceholder}
                helperText={strings.onboarding.teamNameHelper}
                maxLength={MAX_TEAM_NAME_LENGTH}
                autoCapitalize="words"
                errorText={nameError}
                isDisabled={isSubmitting}
                accessibilityLabel={strings.onboarding.teamNameLabel}
                accessibilityHint="Enter a team name between 2 and 60 characters"
              />

              <View
                style={[
                  styles.infoBox,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Info
                  size={16}
                  color={theme.brand.subtleText}
                  strokeWidth={2}
                  style={styles.infoIcon}
                />
                <Text style={[styles.infoText, { color: theme.brand.subtleText }]}>
                  New teams start awaiting billing plan selection before team members and shift creation are activated.
                </Text>
              </View>

              <Button
                label="Create Team"
                variant="primary"
                size="lg"
                isLoading={isSubmitting}
                isDisabled={isFieldEmpty(teamName) || isSubmitting}
                onPress={handleSubmit}
                accessibilityLabel="Create Team"
                style={styles.submitBtn}
              />

              <Button
                label="Have an Invitation Instead?"
                variant="ghost"
                size="md"
                onPress={() => navigateTo('invite_landing')}
                accessibilityLabel="Join with an invitation instead"
              />
            </Card>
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
    paddingTop: spacing[4],
    paddingBottom: spacing[8],
  },
  innerContainer: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  heroHeader: {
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
    textAlign: 'center',
    marginBottom: spacing[1],
  },
  subtitle: {
    ...typography.body,
    textAlign: 'center',
    maxWidth: 340,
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
  formCard: {
    padding: spacing[5],
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing[3],
    marginBottom: spacing[4],
    gap: spacing[2],
  },
  infoIcon: {
    marginTop: 1,
    flexShrink: 0,
  },
  infoText: {
    flex: 1,
    ...typography.meta,
  },
  submitBtn: {
    marginBottom: spacing[2],
  },
});

