/**
 * Rota Mobile — Google Sign-In Component (Native Credential Manager)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.1 (FR-005)
 *
 * Uses native Android Credential Manager via `react-native-nitro-google-signin`
 * with public OAuth client IDs when configured, and keeps the unconfigured fallback
 * explicitly honest without faking auth.
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  View,
  Text,
  Pressable,
  StyleSheet,
  ViewStyle,
} from 'react-native';
import {
  GoogleOneTapSignIn,
  isSuccessResponse,
  isCancelledResponse,
  isNoSavedCredentialFoundResponse,
  statusCodes,
} from 'react-native-nitro-google-signin';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { StatusBadge } from '../ui/StatusBadge';
import { Banner } from '../ui/Banner';
import { strings } from '../../strings/en';
import {
  configureGoogleSignIn,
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
  const [isPromptActive, setIsPromptActive] = useState(false);

  const effectiveDisabled = isDisabled || isPromptActive;

  const handlePress = async () => {
    // Safeguard 11: Prevent concurrent duplicate button presses
    if (effectiveDisabled) return;

    setIsPromptActive(true);

    try {
      configureGoogleSignIn();

      // Native Android Credential Manager flow:
      // Try low-friction silent/credential sign-in first
      let response = await GoogleOneTapSignIn.signIn();

      // If no saved credential on device, prompt explicit account dialog
      if (isNoSavedCredentialFoundResponse(response)) {
        response = await GoogleOneTapSignIn.presentExplicitSignIn();
      }

      if (isSuccessResponse(response)) {
        const idToken = response.data.idToken;
        if (!idToken) {
          onError?.(strings.google.noToken);
        } else {
          await onSuccess?.(idToken);
        }
      } else if (isCancelledResponse(response)) {
        // User dismissed the native account sheet: handle gracefully
        onCancel?.();
      } else {
        onError?.(strings.google.notCompleted);
      }
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code: string }).code === statusCodes.SIGN_IN_CANCELLED
      ) {
        onCancel?.();
      } else if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code: string }).code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE
      ) {
        onError?.('Google Play Services is unavailable or outdated on this device.');
      } else {
        onError?.(err instanceof Error ? err.message : strings.google.cannotOpen);
      }
    } finally {
      setIsPromptActive(false);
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
    minHeight: 52,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[4],
    justifyContent: 'center',
    alignItems: 'center',
  },
  unavailable: {
    borderStyle: 'dashed',
  },
  disabledOpacity: {
    opacity: 0.5,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[3],
  },
  googleIconContainer: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleG: {
    fontSize: typography.body.fontSize,
    fontWeight: '700',
    lineHeight: 18,
  },
  buttonText: {
    fontSize: typography.body.fontSize,
    fontWeight: '600',
  },
  noticeBanner: {
    marginTop: spacing[2],
  },
});
