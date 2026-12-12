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
 * Checks whether Google Sign-In has the required public client IDs for the
 * installed `react-native-nitro-google-signin` SDK.
 * - Android Credential Manager requires the server Web Client ID (`webClientId`).
 * - iOS requires both `webClientId` and `iosClientId`.
 * - Web requires `webClientId`.
 */
export function isGoogleAuthConfigured(
  config: GoogleOAuthClientConfig = getGoogleOAuthConfig(),
  platformOS: string = Platform.OS
): boolean {
  if (platformOS === 'android') {
    return Boolean(config.webClientId);
  }
  if (platformOS === 'ios') {
    return Boolean(config.iosClientId && config.webClientId);
  }
  return Boolean(config.webClientId);
}

let isConfigured = false;

/**
 * Idempotently configures native Google One Tap / Credential Manager.
 * Omits unnecessary OAuth `scopes` so `presentExplicitSignIn()` returns the
 * OIDC `idToken` in a single Credential Manager sheet without triggering a
 * redundant second AuthorizationClient consent flow (P1-3).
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
      ...(config.iosClientId ? { iosClientId: config.iosClientId } : {}),
    });
    isConfigured = true;
    return true;
  } catch (err) {
    console.warn('[GOOGLE_AUTH_CONFIG_ERROR]', err);
    return false;
  }
}

export function resetGoogleSignInConfigForTesting(): void {
  isConfigured = false;
}

/**
 * Formats native Google Sign-In errors into safe, user-facing copy without
 * leaking raw DEVELOPER_ERROR / SHA-1 / Kotlin stack trace internals (P1-3 / P2-7).
 * Returns null when the user intentionally cancelled the prompt.
 */
export function formatGoogleSignInError(
  err: unknown,
  fallbackMessage: string
): string | null {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : '';

  if (code === 'SIGN_IN_CANCELLED') {
    return null;
  }
  if (code === 'PLAY_SERVICES_NOT_AVAILABLE') {
    return 'Google Play Services is unavailable or outdated on this device.';
  }
  if (
    code === 'DEVELOPER_ERROR' ||
    /DEVELOPER_ERROR|SHA-?1|clientId|webClientId|\n\tat /i.test(rawMessage)
  ) {
    return 'Google Sign-In is unavailable on this build right now. Please sign in with your email and password.';
  }
  if (
    code === 'NO_SAVED_CREDENTIAL' ||
    /no credential|no account|no Google account/i.test(rawMessage)
  ) {
    return 'No Google account was found on this device. Add a Google account in device settings or sign in with email.';
  }
  if (rawMessage && rawMessage.trim().length > 0 && rawMessage.length <= 140) {
    return rawMessage.trim();
  }
  return fallbackMessage;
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
