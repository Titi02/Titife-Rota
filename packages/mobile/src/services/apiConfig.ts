/**
 * Rota Mobile — API Base URL Configuration Resolver
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12
 *
 * Security invariants:
 * - Production builds strictly require a valid `https://` EXPO_PUBLIC_API_URL.
 * - Preview-only LAN HTTP is permitted in release-bundled preview APKs ONLY when ALL hold:
 *   1. `EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP === 'true'`
 *   2. `EXPO_PUBLIC_PREVIEW_LAN_HOST` is a validated private RFC-1918 IPv4 or localhost address
 *   3. `EXPO_PUBLIC_PREVIEW_LAN_PORT` is an explicit numeric port (1..65535)
 *   4. The configured `EXPO_PUBLIC_API_URL` is a valid `http://` URL whose exact hostname and
 *      exact port match the configured preview host and port (aligned with Android
 *      `network_security_config.xml`).
 * - Public HTTP URLs, mismatched hosts, mismatched ports, credentials-in-URL, query/hash URLs,
 *   and malformed URLs are strictly rejected with `ApiConfigurationError`.
 */

import { Platform } from 'react-native';

export class ApiConfigurationError extends Error {
  readonly code = 'CONFIG_ERROR' as const;
  readonly reason: string;

  constructor(message: string, reason: string) {
    super(message);
    this.name = 'ApiConfigurationError';
    this.reason = reason;
  }
}

export interface PreviewLanHttpConfig {
  host: string;
  port: string;
}

export interface SanitizedApiConfigDiagnostic {
  mode: 'production_https' | 'preview_lan_http' | 'development' | 'invalid';
  protocol: 'https:' | 'http:' | 'none' | 'invalid';
  hasConfiguredUrl: boolean;
  previewLanHttpAllowed: boolean;
  errorReason?: string;
}

/**
 * Validates that a hostname is strictly an RFC-1918 private LAN IPv4 address or localhost.
 * Rejects public IPs, domain names, wildcards, schemes, ports, brackets, and leading-zero octets.
 */
export function isPrivateLanOrLocalHost(rawHost: string | undefined | null): boolean {
  if (typeof rawHost !== 'string') return false;
  const host = rawHost.trim();
  if (!host || host.length > 64) return false;
  if (/[\s:/?#<>'"\\&*[\]]/.test(host)) return false;

  if (host === 'localhost' || host === '127.0.0.1') {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;

  const parts = ipv4Match.slice(1);
  // Reject ambiguous leading-zero octets (e.g. 010.0.0.1)
  if (parts.some((part) => part.length > 1 && part.startsWith('0'))) {
    return false;
  }

  const octets = parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }

  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;

  return false;
}

export function isValidExplicitPort(rawPort: string | undefined | null): boolean {
  if (typeof rawPort !== 'string') return false;
  const port = rawPort.trim();
  if (!/^\d{1,5}$/.test(port)) return false;
  if (port.startsWith('0')) return false;
  const numeric = Number(port);
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 65535;
}

/**
 * Reads explicit preview-only LAN HTTP flags using direct static `process.env.EXPO_PUBLIC_*`
 * member expressions so `babel-preset-expo` (`expoInlineEnvVars`) inlines them into
 * standalone Android/iOS release bundles.
 */
function readStaticPreviewLanEnv(): {
  allowPreviewLanHttp: string | undefined;
  previewLanHost: string | undefined;
  previewLanPort: string | undefined;
} {
  return {
    allowPreviewLanHttp: process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP,
    previewLanHost: process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST,
    previewLanPort: process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT,
  };
}

/**
 * Resolves explicit preview-only LAN HTTP allowlist config from public build env vars.
 * Returns null unless the preview flag, private LAN host, and explicit numeric port are all valid.
 */
export function resolvePreviewLanHttpConfig(
  envOverride?: Record<string, string | undefined>
): PreviewLanHttpConfig | null {
  const staticEnv = envOverride ? null : readStaticPreviewLanEnv();
  const rawAllow = envOverride
    ? envOverride.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP
    : staticEnv?.allowPreviewLanHttp;

  if (rawAllow !== 'true') {
    return null;
  }

  const rawHost = envOverride
    ? envOverride.EXPO_PUBLIC_PREVIEW_LAN_HOST
    : staticEnv?.previewLanHost;
  const rawPort = envOverride
    ? envOverride.EXPO_PUBLIC_PREVIEW_LAN_PORT
    : staticEnv?.previewLanPort;

  const host = typeof rawHost === 'string' ? rawHost.trim() : '';
  const port = typeof rawPort === 'string' ? rawPort.trim() : '';

  if (!isPrivateLanOrLocalHost(host) || !isValidExplicitPort(port)) {
    return null;
  }

  return { host, port };
}

function parseStrictBaseUrl(rawUrl: string): { parsed: URL; normalized: string } {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiConfigurationError(
      '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (malformed URL).',
      'MALFORMED_URL'
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ApiConfigurationError(
      '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (unsupported protocol).',
      'UNSUPPORTED_PROTOCOL'
    );
  }

  if (!parsed.hostname) {
    throw new ApiConfigurationError(
      '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (missing host).',
      'MISSING_HOST'
    );
  }

  if (parsed.username || parsed.password) {
    throw new ApiConfigurationError(
      '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (credentials not allowed in URL).',
      'CREDENTIALS_IN_URL'
    );
  }

  if (parsed.search || parsed.hash) {
    throw new ApiConfigurationError(
      '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (query or hash not allowed).',
      'UNEXPECTED_QUERY_OR_HASH'
    );
  }

  const normalized = trimmed.replace(/\/+$/, '');
  return { parsed, normalized };
}

export function getApiBaseUrl(): string {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

  if (process.env.NODE_ENV === 'production') {
    if (!configuredUrl) {
      throw new ApiConfigurationError(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol.',
        'MISSING_API_URL'
      );
    }

    const { parsed, normalized } = parseStrictBaseUrl(configuredUrl);

    if (parsed.protocol === 'https:') {
      return normalized;
    }

    // Cleartext http:// is strictly rejected unless explicit preview-only LAN host + port match
    const previewConfig = resolvePreviewLanHttpConfig();
    if (!previewConfig) {
      throw new ApiConfigurationError(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol.',
        'HTTP_NOT_ALLOWED_IN_PRODUCTION'
      );
    }

    const actualHost = parsed.hostname;
    const actualPort = parsed.port;

    if (!isPrivateLanOrLocalHost(actualHost)) {
      throw new ApiConfigurationError(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (non-private HTTP host rejected).',
        'PREVIEW_NON_PRIVATE_HOST'
      );
    }

    if (actualHost !== previewConfig.host) {
      throw new ApiConfigurationError(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (preview LAN host mismatch).',
        'PREVIEW_HOST_MISMATCH'
      );
    }

    if (!actualPort || actualPort !== previewConfig.port) {
      throw new ApiConfigurationError(
        '[FATAL] In production mode, EXPO_PUBLIC_API_URL must be configured and use the https:// protocol (preview LAN port mismatch).',
        'PREVIEW_PORT_MISMATCH'
      );
    }

    return normalized;
  }

  if (configuredUrl && configuredUrl.length > 0) {
    const { normalized } = parseStrictBaseUrl(configuredUrl);
    return normalized;
  }

  // Development fallback: Android emulator reaches host machine via 10.0.2.2
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3000';
  }
  return 'http://localhost:3000';
}

/**
 * Returns a privacy-safe diagnostic snapshot of API configuration state.
 * Never includes credentials, tokens, or full hostnames/URLs.
 */
export function getSanitizedApiConfigDiagnostic(): SanitizedApiConfigDiagnostic {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim() ?? '';
  const hasConfiguredUrl = configuredUrl.length > 0;
  const previewConfig = resolvePreviewLanHttpConfig();

  try {
    const resolved = getApiBaseUrl();
    const parsed = new URL(resolved);
    const protocol = parsed.protocol === 'https:' ? 'https:' : 'http:';
    const mode =
      process.env.NODE_ENV === 'production'
        ? protocol === 'https:'
          ? 'production_https'
          : 'preview_lan_http'
        : 'development';
    return {
      mode,
      protocol,
      hasConfiguredUrl,
      previewLanHttpAllowed: Boolean(previewConfig),
    };
  } catch (err) {
    return {
      mode: 'invalid',
      protocol: hasConfiguredUrl ? 'invalid' : 'none',
      hasConfiguredUrl,
      previewLanHttpAllowed: Boolean(previewConfig),
      errorReason: err instanceof ApiConfigurationError ? err.reason : 'UNKNOWN',
    };
  }
}
