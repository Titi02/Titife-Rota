/**
 * Rota Mobile — Google OAuth Native Client Configuration (Credential Manager)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.1 (FR-005), NFR-010
 *
 * Strictly uses public OAuth client IDs (zero client secrets in mobile bundle).
 * Uses native Android Credential Manager via react-native-nitro-google-signin.
 */

import { Platform } from 'react-native';
import { GoogleOneTapSignIn } from 'react-native-nitro-google-signin';

export interface GoogleOAuthClientConfig {
  webClientId?: string;
  androidClientId?: string;
  iosClientId?: string;
}

function normalizePublicEnvValue(raw: string | undefined): string | undefined {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getGoogleOAuthConfig(): GoogleOAuthClientConfig {
  // Static `process.env.EXPO_PUBLIC_*` reads are required so `babel-preset-expo`
  // inlines public OAuth client IDs into standalone Android/iOS release bundles.
  const webClientId =
    normalizePublicEnvValue(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID) ??
    normalizePublicEnvValue(process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID);
  const androidClientId = normalizePublicEnvValue(
    process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID
  );
  const iosClientId = normalizePublicEnvValue(
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID
  );

  return {
    ...(webClientId ? { webClientId } : {}),
    ...(androidClientId ? { androidClientId } : {}),
    ...(iosClientId ? { iosClientId } : {}),
  };
}

/**
 * Checks whether Google Sign-In has the required public client IDs.
 * Native Android Credential Manager requires the server Web Client ID (audience)
 * and the Android Client ID.
 */
export function isGoogleAuthConfigured(
  config: GoogleOAuthClientConfig = getGoogleOAuthConfig(),
  platformOS: string = Platform.OS
): boolean {
  if (platformOS === 'android') {
    return Boolean(config.androidClientId);
  }
  if (platformOS === 'ios') {
    return Boolean(config.iosClientId);
  }
  return Boolean(config.webClientId);
}

let isConfigured = false;

/**
 * Idempotently configures native Google One Tap / Credential Manager.
 */
export function configureGoogleSignIn(): boolean {
  const config = getGoogleOAuthConfig();
  if (!config.webClientId) {
    return false;
  }

  if (isConfigured) return true;

  try {
    GoogleOneTapSignIn.configure({
      webClientId: config.webClientId,
      scopes: ['openid', 'email', 'profile'],
    });
    isConfigured = true;
    return true;
  } catch (err) {
    console.warn('[GOOGLE_AUTH_CONFIG_ERROR]', err);
    return false;
  }
}

/**
 * Safely signs out of Google Credential Manager with a 1500ms safety timeout.
 * Crucial for BUG-020 (Google account switching on subsequent sign-in).
 */
export async function signOutFromGoogle(): Promise<void> {
  try {
    await Promise.race([
      GoogleOneTapSignIn.signOut(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch (err) {
    console.warn('[GOOGLE_AUTH_SIGNOUT_ERROR]', err);
  }
}
