/**
 * Rota Mobile — API Base URL Configuration Resolver
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12
 *
 * Enforces production HTTPS invariant: In production builds, EXPO_PUBLIC_API_URL
 * must be explicitly configured, non-empty, and use the https:// protocol.
 * In development/test, falls back to Android emulator (10.0.2.2:3000) or localhost:3000.
 */

import { Platform } from 'react-native';

export function getApiBaseUrl(): string {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

  if (process.env.NODE_ENV === 'production') {
    if (!configuredUrl || !configuredUrl.startsWith('https://')) {
      throw new Error(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol.'
      );
    }
    return configuredUrl;
  }

  if (configuredUrl && configuredUrl.length > 0) {
    return configuredUrl;
  }

  // Development fallback: Android emulator reaches host machine via 10.0.2.2
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3000';
  }
  return 'http://localhost:3000';
}
