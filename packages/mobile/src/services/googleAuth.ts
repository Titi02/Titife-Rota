/**
 * Rota Mobile — Google OAuth Public Client Configuration
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.1 (FR-005), NFR-010
 *
 * Strictly uses public OAuth client IDs (zero client secrets in mobile bundle).
 */

import { Platform } from 'react-native';

export interface GoogleOAuthClientConfig {
  webClientId?: string;
  androidClientId?: string;
  iosClientId?: string;
  expoClientId?: string;
}

function readPublicEnv(key: string): string | undefined {
  try {
    const raw = typeof process !== 'undefined' && process.env ? process.env[key] : undefined;
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export function getGoogleOAuthConfig(): GoogleOAuthClientConfig {
  const webClientId =
    readPublicEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID') ??
    readPublicEnv('EXPO_PUBLIC_GOOGLE_CLIENT_ID');
  const androidClientId = readPublicEnv('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID');
  const iosClientId = readPublicEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');

  return {
    ...(webClientId ? { webClientId, expoClientId: webClientId } : {}),
    ...(androidClientId ? { androidClientId } : {}),
    ...(iosClientId ? { iosClientId } : {}),
  };
}

/**
 * Checks whether Google Sign-In has the required public client ID for the active platform.
 * Expo's Google provider calls invariantClientId per platform (`androidClientId` on Android,
 * `iosClientId` on iOS, `webClientId` on web), throwing if the active platform ID is missing.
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

