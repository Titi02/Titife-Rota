/**
 * Rota Mobile — No Access / Not Found Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.2 & Section 12.3
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ShieldX, FileQuestion, Link2Off } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { useAppStore, NotFoundReason } from '../state/appStore';
import { strings } from '../strings/en';

function getReasonCopy(reason: NotFoundReason): {
  title: string;
  defaultDescription: string;
  Icon: typeof ShieldX;
} {
  switch (reason) {
    case 'no_access':
      return {
        title: strings.notFound.titleNoAccess,
        defaultDescription:
          'You do not have access to this team workspace or you are no longer a member.',
        Icon: ShieldX,
      };
    case 'forbidden':
      return {
        title: strings.notFound.titleForbidden,
        defaultDescription:
          'Your current workspace role does not permit viewing this section.',
        Icon: ShieldX,
      };
    case 'invalid_link':
      return {
        title: strings.notFound.titleInvalidLink,
        defaultDescription:
          'This link could not be opened or may have expired.',
        Icon: Link2Off,
      };
    case 'magic_link_disabled':
      return {
        title: strings.notFound.titleMagicDisabled,
        defaultDescription:
          'Magic link sign-in is disabled pending provider specification alignment. Sign in using your email and password.',
        Icon: Link2Off,
      };
    case 'not_found':
    default:
      return {
        title: strings.notFound.titleNotFound,
        defaultDescription:
          'The requested shift, swap, or workspace link is no longer available.',
        Icon: FileQuestion,
      };
  }
}

export const NoAccessNotFoundScreen: React.FC = () => {
  const { isAuthenticated, activeTeam, navigateTo, navigateToSchedule } = useAuth();
  const { theme } = useTheme();
  const reason = useAppStore((s) => s.notFoundReason);
  const customDetail = useAppStore((s) => s.notFoundContext);

  const { title, defaultDescription, Icon } = getReasonCopy(reason);

  const ctaLabel = !isAuthenticated
    ? 'Back to Welcome'
    : activeTeam
    ? 'Return to Schedule'
    : 'Return to Onboarding';

  const handleReturn = () => {
    if (!isAuthenticated) {
      navigateTo('welcome');
    } else if (activeTeam) {
      navigateToSchedule();
    } else {
      navigateTo('onboarding');
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.centerContainer}>
        <Card style={styles.card}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: theme.semantic.error.bg,
                borderColor: theme.semantic.error.border,
              },
            ]}
          >
            <Icon size={28} color={theme.semantic.error.text} strokeWidth={2} />
          </View>

          <Text style={[styles.title, { color: theme.text.primary }]}>{title}</Text>
          <Text style={[styles.description, { color: theme.text.secondary }]}>
            {customDetail || defaultDescription}
          </Text>

          <Button
            label={ctaLabel}
            variant="primary"
            size="lg"
            onPress={handleReturn}
            accessibilityLabel={ctaLabel}
            style={styles.ctaButton}
          />
        </Card>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    padding: spacing[4],
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    padding: spacing[6],
    alignItems: 'center',
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[4],
  },
  title: {
    ...typography.title2,
    textAlign: 'center',
    marginBottom: spacing[2],
  },
  description: {
    ...typography.body,
    textAlign: 'center',
    marginBottom: spacing[5],
  },
  ctaButton: {
    width: '100%',
  },
});

