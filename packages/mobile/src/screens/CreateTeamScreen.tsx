/**
 * Rota Mobile, Dedicated Create Team Screen (redesign: design-reference CreateTeam)
 * Collects the team name only, as the createTeam API accepts (owner decision, Phase 3): the mock's
 * industry, time zone and Team ID rows are not shown. Validation (2 to 60), the
 * endpoint-unavailable banner and the invitation link are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-018, FR-019, Section 12.2
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ArrowRight, Building2, Crown, Info, ServerOff } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii } from '../theme/spacing';
import { AuthScaffold, AuthFormCard } from '../components/auth/AuthScaffold';
import { Banner } from '../components/ui/Banner';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import {
  isFieldEmpty,
  MAX_TEAM_NAME_LENGTH,
  validateTeamCreation,
} from '../utils/validation';
import { createTeam } from '../services/onboardingApi';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { strings } from '../strings/en';

export const CreateTeamScreen: React.FC = () => {
  const { completeOnboardingTeam, goBack, navigateTo } = useAuth();
  const { theme } = useTheme();
  const { scrollViewRef, scrollToError } = useFormScrollToError();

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
      const msg = validation.error || strings.onboarding.teamNameInvalid;
      setNameError(msg);
      scrollToError({ message: msg });
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await createTeam(teamName);

      if (result.success && result.data) {
        await completeOnboardingTeam(result.data.team);
        return;
      }

      if (result.error?.isEndpointUnavailable) {
        setUnavailableError(result.error.message);
        scrollToError({ message: result.error.message });
        return;
      }

      if (result.error?.fieldErrors?.name) {
        setNameError(result.error.fieldErrors.name);
        scrollToError({ message: result.error.fieldErrors.name });
        return;
      }

      const fallbackMsg = result.error?.message || strings.onboarding.createFailed;
      setServerError(fallbackMsg);
      scrollToError({ message: fallbackMsg });
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : strings.onboarding.createFailed;
      setServerError(msg);
      scrollToError({ message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const ownerChip = (
    <View style={[styles.ownerChip, { backgroundColor: theme.brand.subtleBg }]}>
      <Crown size={14} color={theme.brand.subtleText} strokeWidth={2} />
      <Text style={[styles.ownerChipText, { color: theme.brand.subtleText }]}>{strings.onboarding.ownerChip}</Text>
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      <Button
        label={strings.onboarding.createWorkspace}
        variant="primary"
        size="lg"
        rightIcon={<ArrowRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
        isLoading={isSubmitting}
        isDisabled={isFieldEmpty(teamName) || isSubmitting}
        onPress={handleSubmit}
        accessibilityLabel={strings.onboarding.createWorkspace}
      />
      <Button
        label={strings.onboarding.haveInvitation}
        variant="ghost"
        size="md"
        onPress={() => navigateTo('invite_landing')}
        accessibilityLabel={strings.onboarding.haveInvitation}
        style={styles.centered}
      />
    </View>
  );

  return (
    <AuthScaffold
      title={strings.onboarding.createTeamTitle}
      subtitle={strings.onboarding.createTeamSubtitle}
      onBack={handleBack}
      backLabel={strings.common.back}
      showBrandTile={false}
      headerAccessory={ownerChip}
      footer={footer}
      scrollViewRef={scrollViewRef}
    >
      <AuthFormCard>
        {serverError ? <ErrorBanner message={serverError} onDismiss={() => setServerError(null)} /> : null}

        {unavailableError ? (
          <Banner
            tone="warning"
            icon={ServerOff}
            title={strings.onboarding.endpointUnavailableTitle}
            message={unavailableError}
          />
        ) : null}

        <TextField
          label={strings.onboarding.teamNameLabel}
          value={teamName}
          onChangeText={handleNameChange}
          onBlur={handleNameBlur}
          placeholder={strings.onboarding.teamNamePlaceholder}
          maxLength={MAX_TEAM_NAME_LENGTH}
          autoCapitalize="words"
          leftIcon={<Building2 size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={nameError}
          isDisabled={isSubmitting}
          accessibilityLabel={strings.onboarding.teamNameLabel}
          accessibilityHint={strings.onboarding.teamNameHint}
          style={styles.nameField}
        />
        {!nameError ? (
          <View style={styles.helperRow}>
            <Text style={[styles.helperText, { color: theme.text.muted }]}>{strings.onboarding.teamNameHelper}</Text>
            <Text style={[styles.helperText, styles.count, { color: theme.text.muted }]}>
              {strings.onboarding.teamNameCount(teamName.length, MAX_TEAM_NAME_LENGTH)}
            </Text>
          </View>
        ) : null}

        <View style={[styles.note, { backgroundColor: theme.surface.card, borderColor: theme.border.dashed }]}>
          <View style={[styles.noteTile, { backgroundColor: theme.accents.blue.bg }]}>
            <Info size={18} color={theme.accents.blue.icon} strokeWidth={1.8} />
          </View>
          <Text style={[styles.noteText, { color: theme.text.secondary }]}>{strings.onboarding.billingNote}</Text>
        </View>
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  ownerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: spacing[3],
    borderRadius: radii.pill,
  },
  ownerChipText: {
    ...typography.badgeLg,
  },
  nameField: {
    marginBottom: 0,
  },
  helperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
    marginBottom: spacing[5],
  },
  helperText: {
    ...typography.meta,
  },
  count: {
    fontVariant: ['tabular-nums'],
  },
  note: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radii.card,
    paddingVertical: spacing[3],
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  noteTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteText: {
    ...typography.bodySm,
    flex: 1,
  },
  footer: {
    alignSelf: 'stretch',
    gap: 4,
  },
  centered: {
    alignSelf: 'center',
  },
});
