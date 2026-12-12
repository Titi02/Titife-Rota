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
} from 'react-native-nitro-google-signin';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { googleBrand } from '../../theme/brand';
import { StatusBadge } from '../ui/StatusBadge';
import { Banner } from '../ui/Banner';
import { strings } from '../../strings/en';
import {
  configureGoogleSignIn,
  formatGoogleSignInError,
  getGoogleOAuthConfig,
  isGoogleAuthConfigured,
} from '../../services/googleAuth';

export interface GoogleSignInButtonProps {
  style?: ViewStyle;
  isDisabled?: boolean;
  onSuccess?: (idToken: string) => void | Promise<void>;
  onError?: (errorMessage: string) => void;
  onCancel?: () => void;
}

export type GoogleAuthState = 'idle' | 'unconfigured' | 'loading' | 'error';

/**
 * Official Google "G" mark (four-colour). Rendered as vectors so it keeps its exact
 * proportions and brand colours on both light and dark surfaces.
 */
const GoogleLogoMark: React.FC = () => (
  <View
    style={styles.googleIconContainer}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
  >
    <Svg width={20} height={20} viewBox="0 0 18 18">
      <Path
        fill={googleBrand.blue}
        d="M17.64 9.2045c0-.6381-.0573-1.2518-.1636-1.8409H9v3.4814h4.8436c-.2086 1.125-.8427 2.0782-1.7959 2.7164v2.2581h2.9087c1.7018-1.5668 2.6836-3.874 2.6836-6.615z"
      />
      <Path
        fill={googleBrand.green}
        d="M9 18c2.43 0 4.4673-.806 5.9564-2.1805l-2.9087-2.2581c-.8059.54-1.8368.859-3.0477.859-2.344 0-4.3282-1.5831-5.036-3.7104H.9574v2.3318C2.4382 15.9832 5.4818 18 9 18z"
      />
      <Path
        fill={googleBrand.yellow}
        d="M3.964 10.71c-.18-.54-.2822-1.1168-.2822-1.71s.1023-1.17.2823-1.71V4.9582H.9574A8.9965 8.9965 0 0 0 0 9c0 1.4523.3477 2.8273.9574 4.0418L3.964 10.71z"
      />
      <Path
        fill={googleBrand.red}
        d="M9 3.5795c1.3214 0 2.5077.4541 3.4405 1.346l2.5813-2.5814C13.4632.8918 11.4259 0 9 0 5.4818 0 2.4382 2.0168.9574 4.9582L3.964 7.29C4.6718 5.1627 6.656 3.5795 9 3.5795z"
      />
    </Svg>
  </View>
);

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
          <GoogleLogoMark />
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
      const configured = configureGoogleSignIn();
      if (!configured) {
        onError?.(strings.google.unavailableMessage);
        return;
      }

      // BUG-020: Always present the explicit Android Credential Manager account picker
      // (GetSignInWithGoogleOption) on an explicit button tap rather than filtered One Tap
      // (setFilterByAuthorizedAccounts=true), so users can freely switch among all Google
      // accounts registered on the device without revoking unrelated OAuth grants.
      let response = await GoogleOneTapSignIn.presentExplicitSignIn();

      if (isNoSavedCredentialFoundResponse(response)) {
        response = await GoogleOneTapSignIn.createAccount();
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
      } else if (isNoSavedCredentialFoundResponse(response)) {
        onError?.(
          'No Google account was found on this device. Add a Google account in device settings or sign in with email.'
        );
      } else {
        onError?.(strings.google.notCompleted);
      }
    } catch (err: unknown) {
      const formattedError = formatGoogleSignInError(err, strings.google.cannotOpen);
      if (formattedError === null) {
        onCancel?.();
      } else {
        onError?.(formattedError);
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
            <GoogleLogoMark />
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: typography.body.fontSize,
    fontWeight: '600',
  },
  noticeBanner: {
    marginTop: spacing[2],
  },
});
