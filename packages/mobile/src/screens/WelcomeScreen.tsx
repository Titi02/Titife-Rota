/**
 * Rota Mobile — Welcome Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
 * Design: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarCheck, ArrowLeftRight, Users, ArrowRight } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ToastBanner } from '../components/ui/ToastBanner';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { useAuth } from '../context/AuthContext';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';

export const WelcomeScreen: React.FC = () => {
  const { navigateTo, loginWithGoogle } = useAuth();
  const { theme } = useTheme();
  const sessionNotice = useAppStore((s) => s.sessionNotice);
  const setSessionNotice = useAppStore((s) => s.setSessionNotice);
  const [googleError, setGoogleError] = useState('');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const pillars = [
    {
      icon: CalendarCheck,
      title: strings.welcome.pillar1Title,
      description: strings.welcome.pillar1Desc,
    },
    {
      icon: ArrowLeftRight,
      title: strings.welcome.pillar2Title,
      description: strings.welcome.pillar2Desc,
    },
    {
      icon: Users,
      title: strings.welcome.pillar3Title,
      description: strings.welcome.pillar3Desc,
    },
  ];

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerContainer}>
          {/* Brand Header */}
          <View style={styles.brandContainer}>
            <View
              style={[
                styles.logoBadge,
                { backgroundColor: theme.action.primaryBg },
              ]}
            >
              <Text style={[styles.logoText, { color: theme.action.primaryText }]}>
                R
              </Text>
            </View>
            <Text style={[styles.brandTitle, { color: theme.text.primary }]}>
              {strings.welcome.title}
            </Text>
            <Text style={[styles.tagline, { color: theme.text.secondary }]}>
              {strings.welcome.tagline}
            </Text>
          </View>

          {/* Operational Pillars */}
          {sessionNotice ? (
            <ToastBanner
              visible={true}
              type="warning"
              message={sessionNotice}
              onDismiss={() => setSessionNotice(null)}
              style={{ marginBottom: spacing[4] }}
            />
          ) : null}

          <View style={styles.pillarsContainer}>
            {pillars.map((item) => {
              const PillarIcon = item.icon;
              return (
                <Card key={item.title} variant="elevated" style={styles.pillarCard}>
                  <View style={styles.pillarRow}>
                    <View
                      style={[
                        styles.pillarIconBox,
                        {
                          backgroundColor: theme.brand.subtleBg,
                          borderColor: theme.brand.subtleBorder,
                        },
                      ]}
                    >
                      <PillarIcon
                        size={20}
                        color={theme.brand.accent}
                        strokeWidth={2}
                      />
                    </View>
                    <View style={styles.pillarTextContainer}>
                      <Text
                        style={[styles.pillarTitle, { color: theme.text.primary }]}
                      >
                        {item.title}
                      </Text>
                      <Text
                        style={[
                          styles.pillarDescription,
                          { color: theme.text.secondary },
                        ]}
                      >
                        {item.description}
                      </Text>
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>

          {/* Action Tray in Thumb Zone */}
          <View style={styles.actionTray}>
            <Button
              label={strings.welcome.createAccount}
              variant="primary"
              size="lg"
              onPress={() => navigateTo('register')}
              accessibilityLabel={strings.welcome.createAccount}
              accessibilityHint="Navigates to registration screen"
              style={styles.primaryButton}
            />

            <Button
              label={strings.welcome.signIn}
              variant="outline"
              size="lg"
              onPress={() => navigateTo('signin')}
              accessibilityLabel={strings.welcome.signIn}
              accessibilityHint="Navigates to login screen"
              style={styles.secondaryButton}
            />

            {googleError ? (
              <ErrorBanner
                message={googleError}
                onDismiss={() => setGoogleError('')}
                style={{ marginBottom: spacing[2] }}
              />
            ) : null}

            <GoogleSignInButton
              isDisabled={isGoogleLoading}
              onSuccess={async (idToken) => {
                setIsGoogleLoading(true);
                setGoogleError('');
                const res = await loginWithGoogle(idToken);
                setIsGoogleLoading(false);
                if (!res.success) {
                  setGoogleError(res.error || 'Google sign-in failed');
                }
              }}
              onError={(msg) => setGoogleError(msg)}
              style={styles.googleButton}
            />

            <Pressable
              onPress={() => navigateTo('invite_landing')}
              accessibilityRole="link"
              accessibilityLabel="Have an invitation link? Preview here"
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
              style={({ pressed }) => [
                styles.inviteRow,
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text
                style={[styles.inviteLinkText, { color: theme.brand.accent }]}
              >
                {strings.welcome.inviteLink}
              </Text>
              <ArrowRight
                size={15}
                color={theme.brand.accent}
                strokeWidth={2}
                style={styles.inviteArrow}
              />
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[8],
    paddingBottom: spacing[6],
  },
  innerContainer: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    justifyContent: 'space-between',
  },
  brandContainer: {
    alignItems: 'center',
    marginBottom: spacing[6],
  },
  logoBadge: {
    width: 64,
    height: 64,
    borderRadius: radii.xl,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  logoText: {
    ...typography.display,
    fontSize: 32,
    lineHeight: 38,
  },
  brandTitle: {
    ...typography.display,
    marginBottom: spacing[2],
  },
  tagline: {
    ...typography.bodyLg,
    textAlign: 'center',
    maxWidth: 320,
  },
  pillarsContainer: {
    marginBottom: spacing[6],
    gap: spacing[3],
  },
  pillarCard: {
    padding: spacing[3] + 2,
  },
  pillarRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pillarIconBox: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing[3],
    flexShrink: 0,
  },
  pillarTextContainer: {
    flex: 1,
  },
  pillarTitle: {
    ...typography.headline,
    marginBottom: 2,
  },
  pillarDescription: {
    ...typography.meta,
  },
  actionTray: {
    width: '100%',
    marginTop: 'auto',
  },
  primaryButton: {
    marginBottom: spacing[3],
  },
  secondaryButton: {
    marginBottom: spacing[2],
  },
  googleButton: {
    marginBottom: spacing[3],
  },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: spacing[12],
    paddingVertical: spacing[2],
  },
  inviteLinkText: {
    ...typography.caption,
    fontWeight: '600',
  },
  inviteArrow: {
    marginLeft: spacing[1],
  },
});
