/**
 * Rota Mobile, Language Screen (redesign: design-reference Language)
 * Authority: REDESIGN_HANDOFF.md section 7 row 27 and section 10 (language is `en` only)
 *
 * Pushed screen (route `language`) opened from Settings. English is the only language the
 * backend accepts, so it is the single, selected option. Nothing is saved from here.
 * The mock's "Coming soon" languages are placeholder content (handoff section 11) and are not shown.
 */

import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useUserSettings } from '../hooks/useSettings';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Banner } from '../components/ui/Banner';
import { IconTile } from '../components/ui/IconTile';
import { ListGroup } from '../components/ui/ListGroup';
import { RadioRow } from '../components/ui/RadioCard';

export const LanguageScreen: React.FC = () => {
  const { goBack } = useAuth();
  const { theme } = useTheme();
  const settingsQuery = useUserSettings();
  const language = settingsQuery.data?.language?.value ?? 'en';

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
      <ScreenHeader
        title={strings.settings.languageTitle}
        subtitle={strings.settings.languageScreenSubtitle}
        onBack={goBack}
        backLabel={strings.settings.screenTitle.toLowerCase()}
      />
      <ScrollView style={styles.flex} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <ListGroup
          label={strings.settings.languageAvailableLabel}
          accessibilityRole="radiogroup"
          accessibilityLabel={strings.settings.languageTitle}
        >
          <RadioRow
            title={strings.settings.languageEnglish}
            subtitle={strings.settings.languageEnglishNative}
            leading={<IconTile code={strings.settings.languageEnglishCode} accent="purple" />}
            selected={language === 'en'}
          />
        </ListGroup>

        <Banner tone="info" message={strings.settings.languageNote} />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
});
