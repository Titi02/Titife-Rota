/**
 * Rota Mobile, Google Sign-In Component (redesign: outline pill, design-reference SignIn)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.1 (FR-005)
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
import { Banner } from '../ui/Banner';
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

    const unconfiguredNotice = strings.google.unavailableMessage;
    setShowUnavailableNotice((prev) => !prev);
    onError?.(unconfiguredNotice);
  };

  return (
    <View style={[styles.container, style]}>
      <Pressable
        onPress={handlePress}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={strings.google.unavailableA11y}
        accessibilityHint={strings.auth.googleUnavailableHint}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: theme.surface.card,
            borderColor: theme.action.outlineBorder,
          },
          styles.unavailable,
          pressed && !isDisabled && { backgroundColor: theme.surface.hover },
          isDisabled && styles.disabledOpacity,
        ]}
      >
        <View style={styles.contentRow}>
          <GoogleLogoBadge />
          <Text style={[styles.buttonText, { color: theme.text.secondary }]}>
            {strings.google.continue}
          </Text>
          <StatusBadge label={strings.google.unavailableBadge} variant="neutral" />
        </View>
      </Pressable>

      {showUnavailableNotice ? (
        <Banner
          tone="neutral"
          title={strings.google.unavailableTitle}
          message={strings.google.unavailableMessage}
          onDismiss={() => setShowUnavailableNotice(false)}
          dismissLabel={strings.google.dismissNotice}
          style={styles.noticeBanner}
        />
      ) : null}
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
        onError?.(strings.google.noToken);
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
        response.error?.message || strings.google.notCompleted;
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
          : strings.google.cannotOpen
      );
    }
  };

  return (
    <View style={[styles.container, style]}>
      <Pressable
        onPress={handlePress}
        disabled={effectiveDisabled}
        accessibilityRole="button"
        accessibilityLabel={strings.google.continue}
        accessibilityState={{ disabled: effectiveDisabled, busy: isPromptActive }}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: theme.surface.card,
            borderColor: theme.action.outlineBorder,
          },
          pressed && !effectiveDisabled && { backgroundColor: theme.surface.hover },
          effectiveDisabled && styles.disabledOpacity,
        ]}
      >
        <View style={styles.contentRow}>
          {isPromptActive ? (
            <ActivityIndicator size="small" color={theme.brand.bright} />
          ) : (
            <GoogleLogoBadge />
          )}
          <Text style={[styles.buttonText, { color: theme.text.primary }]}>
            {isPromptActive ? strings.google.connecting : strings.google.continue}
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
    minHeight: 54,
    borderRadius: radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  unavailable: {
    opacity: 0.75,
  },
  disabledOpacity: {
    opacity: 0.55,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleIconContainer: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  googleG: {
    ...typography.badge,
    fontSize: 12,
    lineHeight: 14,
  },
  buttonText: {
    ...typography.button,
    flexShrink: 1,
  },
  noticeBanner: {
    marginTop: spacing[3],
    marginBottom: 0,
  },
});
