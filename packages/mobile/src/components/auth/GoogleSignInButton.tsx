/**
 * Rota Mobile — Google Sign-In Component
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.1 (FR-005)
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 3 & Section 7.1
 *
 * Uses Expo Auth Session (`expo-auth-session/providers/google`) with public OAuth client IDs
 * when configured, and keeps the unconfigured fallback explicitly honest without faking auth.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  View,
  Text,
  Pressable,
  StyleSheet,
  ViewStyle,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Google from 'expo-auth-session/providers/google';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { StatusBadge } from '../ui/StatusBadge';
import { strings } from '../../strings/en';
import {
  getGoogleOAuthConfig,
  isGoogleAuthConfigured,
} from '../../services/googleAuth';

const GOOGLE_BRAND_BLUE = '#4285F4';

export interface GoogleSignInButtonProps {
  style?: ViewStyle;
  isDisabled?: boolean;
  onSuccess?: (idToken: string) => void | Promise<void>;
  onError?: (errorMessage: string) => void;
  onCancel?: () => void;
}

export type GoogleAuthState = 'idle' | 'unconfigured' | 'loading' | 'error';

const GoogleLogoBadge: React.FC = () => {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.googleIconContainer,
        {
          backgroundColor: theme.surface.card,
          borderColor: GOOGLE_BRAND_BLUE,
        },
      ]}
    >
      <Text style={[styles.googleG, { color: GOOGLE_BRAND_BLUE }]}>G</Text>
    </View>
  );
};

const UnconfiguredGoogleButton: React.FC<GoogleSignInButtonProps> = ({
  style,
  isDisabled = false,
  onError,
}) => {
  const { theme } = useTheme();
  const [showUnavailableNotice, setShowUnavailableNotice] = useState(false);

  const handlePress = () => {
    if (isDisabled) return;

    const unconfiguredNotice =
      'Google Sign-In is pending OAuth configuration (client ID and backend verification). Please use your email and password to sign in.';
    setShowUnavailableNotice((prev) => !prev);
    onError?.(unconfiguredNotice);
  };

  return (
    <View style={[styles.container, style]}>
      <Pressable
        onPress={handlePress}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google — currently unavailable"
        accessibilityHint={strings.auth.googleUnavailableHint}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: theme.surface.inset,
            borderColor: theme.border.subtle,
          },
          pressed && !isDisabled && { opacity: 0.85 },
          isDisabled && styles.disabledOpacity,
        ]}
      >
        <View style={styles.contentRow}>
          <GoogleLogoBadge />
          <Text style={[styles.buttonText, { color: theme.text.secondary }]}>
            Continue with Google
          </Text>
          <StatusBadge label="Unavailable" variant="neutral" size="sm" />
        </View>
      </Pressable>

      {showUnavailableNotice && (
        <View
          style={[
            styles.noticeBanner,
            {
              backgroundColor: theme.canvas.subtle,
              borderColor: theme.border.subtle,
            },
          ]}
          accessibilityLiveRegion="polite"
        >
          <View style={styles.noticeHeaderRow}>
            <Text style={[styles.noticeTitle, { color: theme.text.primary }]}>
              Google Sign-In Not Enabled
            </Text>
            <Pressable
              onPress={() => setShowUnavailableNotice(false)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss Google sign-in notice"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.dismissHitArea,
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text style={[styles.dismissText, { color: theme.brand.accent }]}>
                Dismiss
              </Text>
            </Pressable>
          </View>
          <Text style={[styles.noticeMessage, { color: theme.text.secondary }]}>
            Google Sign-In is pending OAuth configuration (client ID and backend verification). Please use your email and password to sign in.
          </Text>
        </View>
      )}
    </View>
  );
};

const ConfiguredGoogleButton: React.FC<GoogleSignInButtonProps> = ({
  style,
  isDisabled = false,
  onSuccess,
  onError,
  onCancel,
}) => {
  const { theme } = useTheme();
  const config = getGoogleOAuthConfig();
  const [isPromptActive, setIsPromptActive] = useState(false);
  const handledTokenRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      WebBrowser.maybeCompleteAuthSession();
    } catch {
      // Safe no-op outside browser/native redirect contexts
    }
  }, []);

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    ...config,
    selectAccount: true,
  });

  useEffect(() => {
    if (!response) return;

    if (response.type === 'success') {
      const idToken =
        response.authentication?.idToken ??
        (typeof response.params?.id_token === 'string'
          ? response.params.id_token
          : undefined);

      if (!idToken) {
        setIsPromptActive(false);
        onError?.('Google did not return an identity token. Please try again.');
        return;
      }

      if (handledTokenRef.current === idToken) {
        return;
      }
      handledTokenRef.current = idToken;

      Promise.resolve(onSuccess?.(idToken)).finally(() => {
        setIsPromptActive(false);
      });
      return;
    }

    setIsPromptActive(false);

    if (response.type === 'cancel' || response.type === 'dismiss') {
      onCancel?.();
      return;
    }

    if (response.type === 'error') {
      const errMessage =
        response.error?.message || 'Google Sign-In could not be completed.';
      onError?.(errMessage);
    }
  }, [response, onSuccess, onError, onCancel]);

  const effectiveDisabled = isDisabled || !request || isPromptActive;

  const handlePress = async () => {
    if (effectiveDisabled) return;
    handledTokenRef.current = null;
    setIsPromptActive(true);
    try {
      const result = await promptAsync();
      if (result.type === 'cancel' || result.type === 'dismiss') {
        setIsPromptActive(false);
      }
    } catch (err) {
      setIsPromptActive(false);
      onError?.(
        err instanceof Error
          ? err.message
          : 'Unable to open Google Sign-In.'
      );
    }
  };

  return (
    <View style={[styles.container, style]}>
      <Pressable
        onPress={handlePress}
        disabled={effectiveDisabled}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        accessibilityState={{ disabled: effectiveDisabled, busy: isPromptActive }}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: theme.surface.card,
            borderColor: theme.border.default,
          },
          pressed && !effectiveDisabled && { backgroundColor: theme.surface.inset },
          effectiveDisabled && styles.disabledOpacity,
        ]}
      >
        <View style={styles.contentRow}>
          {isPromptActive ? (
            <ActivityIndicator size="small" color={theme.brand.accent} />
          ) : (
            <GoogleLogoBadge />
          )}
          <Text style={[styles.buttonText, { color: theme.text.primary }]}>
            {isPromptActive ? 'Connecting with Google...' : 'Continue with Google'}
          </Text>
        </View>
      </Pressable>
    </View>
  );
};

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = (props) => {
  const config = getGoogleOAuthConfig();
  if (!isGoogleAuthConfigured(config, Platform.OS)) {
    return <UnconfiguredGoogleButton {...props} />;
  }
  return <ConfiguredGoogleButton {...props} />;
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  button: {
    width: '100%',
    minHeight: spacing[12],
    borderRadius: radii.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  disabledOpacity: {
    opacity: 0.5,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
  },
  googleIconContainer: {
    width: 24,
    height: 24,
    borderRadius: radii.full,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  googleG: {
    ...typography.caption,
    fontWeight: '700',
  },
  buttonText: {
    ...typography.headline,
    fontSize: 15,
    lineHeight: 20,
  },
  noticeBanner: {
    marginTop: spacing[2],
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing[3],
  },
  noticeHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[1],
  },
  noticeTitle: {
    ...typography.caption,
    fontWeight: '700',
  },
  dismissHitArea: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  dismissText: {
    ...typography.caption,
    fontWeight: '600',
  },
  noticeMessage: {
    ...typography.meta,
  },
});
