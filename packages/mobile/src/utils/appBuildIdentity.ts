/**
 * Rota Mobile — Native Application Version & Build Identity Resolver (P1-1)
 *
 * Uses `expo-application` (`nativeApplicationVersion` / `nativeBuildVersion`) as the
 * authoritative runtime source on standalone Android/iOS builds, falling back to
 * `expo-constants` (`expoConfig.version` / `expoConfig.android.versionCode`) and
 * `APP_VERSION`. Never fabricates a placeholder build number (e.g., "Build 1") when
 * the native build number is unavailable.
 */

import { APP_VERSION } from '../services/notificationService';

export interface AppBuildIdentity {
  version: string;
  buildNumber: string | null;
}

export interface AppBuildIdentitySources {
  nativeApplicationVersion?: string | null;
  nativeBuildVersion?: string | null;
  expoConfigVersion?: string | null;
  expoConfigVersionCode?: number | string | null;
  fallbackVersion?: string;
}

function normalizeNonEmpty(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return String(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function readRuntimeBuildSources(): AppBuildIdentitySources {
  let nativeApplicationVersion: string | null = null;
  let nativeBuildVersion: string | null = null;
  let expoConfigVersion: string | null = null;
  let expoConfigVersionCode: number | string | null = null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Application = require('expo-application');
    nativeApplicationVersion = normalizeNonEmpty(Application?.nativeApplicationVersion);
    nativeBuildVersion = normalizeNonEmpty(Application?.nativeBuildVersion);
  } catch {
    // Native module unavailable in Vitest/Node or web
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ConstantsModule = require('expo-constants');
    const Constants = ConstantsModule?.default ?? ConstantsModule;
    expoConfigVersion = normalizeNonEmpty(Constants?.expoConfig?.version);
    expoConfigVersionCode =
      Constants?.expoConfig?.android?.versionCode ?? null;
  } catch {
    // expo-constants unavailable
  }

  return {
    nativeApplicationVersion,
    nativeBuildVersion,
    expoConfigVersion,
    expoConfigVersionCode,
    fallbackVersion: APP_VERSION,
  };
}

export function resolveAppBuildIdentity(
  sources?: AppBuildIdentitySources
): AppBuildIdentity {
  const resolved = sources ?? readRuntimeBuildSources();
  const version =
    normalizeNonEmpty(resolved.nativeApplicationVersion) ??
    normalizeNonEmpty(resolved.expoConfigVersion) ??
    normalizeNonEmpty(resolved.fallbackVersion) ??
    APP_VERSION;

  const buildNumber =
    normalizeNonEmpty(resolved.nativeBuildVersion) ??
    normalizeNonEmpty(resolved.expoConfigVersionCode) ??
    null;

  return { version, buildNumber };
}

export function formatAppBuildSubtitle(identity: AppBuildIdentity): string {
  if (identity.buildNumber) {
    return `Version ${identity.version} (Build ${identity.buildNumber})`;
  }
  return `Version ${identity.version}`;
}

export function formatAppBuildAccessibilityLabel(identity: AppBuildIdentity): string {
  if (identity.buildNumber) {
    return `Rota version ${identity.version}, build ${identity.buildNumber}`;
  }
  return `Rota version ${identity.version}`;
}
