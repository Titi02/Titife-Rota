/**
 * Preview-only Android Network Security Config plugin for local LAN backend testing (BUG-040 / INT-7).
 *
 * Security invariants:
 * - Strictly active ONLY when `EAS_BUILD_PROFILE === 'preview'` AND `ROTA_PREVIEW_CLEARTEXT_HOST`
 *   is an explicit private LAN IPv4 / localhost address.
 * - Complete no-op for `production`, `development`, and all other profiles.
 * - Globally denies cleartext HTTP (`base-config cleartextTrafficPermitted="false"`) and permits
 *   cleartext strictly for the single configured local host (`includeSubdomains="false"`).
 * - Never sets blanket `android:usesCleartextTraffic="true"`.
 */

const fs = require('node:fs');
const path = require('node:path');

const NETWORK_SECURITY_CONFIG_FILENAME = 'network_security_config.xml';
const NETWORK_SECURITY_CONFIG_RESOURCE = '@xml/network_security_config';

function isValidPreviewCleartextHost(rawHost) {
  if (typeof rawHost !== 'string') return false;
  const host = rawHost.trim();
  if (!host || host.length > 64) return false;
  if (/[\s:/?#<>'"\\&*]/.test(host)) return false;

  if (host === 'localhost' || host === '127.0.0.1') {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;

  const octets = ipv4Match.slice(1).map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }

  const [a, b] = octets;
  // Strictly RFC-1918 private LAN ranges only
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;

  return false;
}

function resolvePreviewCleartextHost(env = process.env) {
  if (!env || env.EAS_BUILD_PROFILE !== 'preview') {
    return null;
  }
  const candidate = typeof env.ROTA_PREVIEW_CLEARTEXT_HOST === 'string'
    ? env.ROTA_PREVIEW_CLEARTEXT_HOST.trim()
    : '';
  if (!isValidPreviewCleartextHost(candidate)) {
    return null;
  }

  // Keep Android network_security_config.xml strictly aligned with JS preview LAN host config.
  const jsPreviewHost = typeof env.EXPO_PUBLIC_PREVIEW_LAN_HOST === 'string'
    ? env.EXPO_PUBLIC_PREVIEW_LAN_HOST.trim()
    : '';
  if (jsPreviewHost && jsPreviewHost !== candidate) {
    return null;
  }

  const configuredApiUrl = typeof env.EXPO_PUBLIC_API_URL === 'string'
    ? env.EXPO_PUBLIC_API_URL.trim()
    : '';
  if (configuredApiUrl) {
    try {
      const parsed = new URL(configuredApiUrl);
      if (parsed.protocol === 'http:' && parsed.hostname !== candidate) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return candidate;
}

function buildNetworkSecurityConfigXml(host) {
  if (!isValidPreviewCleartextHost(host)) {
    throw new Error(`Refusing to generate network_security_config.xml for non-local host: ${String(host)}`);
  }
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<network-security-config>',
    '  <base-config cleartextTrafficPermitted="false" />',
    '  <domain-config cleartextTrafficPermitted="true">',
    `    <domain includeSubdomains="false">${host}</domain>`,
    '  </domain-config>',
    '</network-security-config>',
    '',
  ].join('\n');
}

function withPreviewNetworkSecurityConfig(config) {
  const host = resolvePreviewCleartextHost(process.env);
  if (!host) {
    return config;
  }

  const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
  const xmlContent = buildNetworkSecurityConfigXml(host);

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, NETWORK_SECURITY_CONFIG_FILENAME),
        xmlContent,
        'utf8'
      );
      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    mainApplication.$['android:networkSecurityConfig'] = NETWORK_SECURITY_CONFIG_RESOURCE;
    return modConfig;
  });

  return config;
}

withPreviewNetworkSecurityConfig.isValidPreviewCleartextHost = isValidPreviewCleartextHost;
withPreviewNetworkSecurityConfig.resolvePreviewCleartextHost = resolvePreviewCleartextHost;
withPreviewNetworkSecurityConfig.buildNetworkSecurityConfigXml = buildNetworkSecurityConfigXml;

module.exports = withPreviewNetworkSecurityConfig;
