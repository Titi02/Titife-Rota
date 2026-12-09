/**
 * Rota Mobile — Standalone API Configuration, BUG-040 Cold-Start Routing,
 * BUG-050 Manual Entry & Loading-State Cleanup Regression Suite.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ApiConfigurationError,
  getApiBaseUrl,
  getSanitizedApiConfigDiagnostic,
  isPrivateLanOrLocalHost,
  isValidExplicitPort,
  resolvePreviewLanHttpConfig,
} from '../services/apiConfig';
import {
  apiRequest,
  refreshSessionSingleFlight,
  registerSessionRefreshDelegate,
  resetRefreshMutexForTests,
} from '../services/apiClient';
import {
  loginWithPassword,
  registerWithPassword,
  fetchCurrentUserMe,
  requestPasswordReset,
} from '../services/authApi';
import {
  fetchTeamShifts,
  fetchUpcomingShifts,
  fetchShiftDetail,
  createShift,
  updateShift,
  deleteShift,
} from '../services/scheduleApi';
import {
  previewInvite,
  acceptInvite,
  createTeam,
  isTerminalInviteError,
} from '../services/onboardingApi';
import { fetchTeamSubscription } from '../services/billingApi';
import { getTeamDetails } from '../services/teamApi';
import {
  createDeepLinkDeliveryGuard,
  extractInviteToken,
  logSafeDeepLinkEvent,
  parseDeepLink,
  resolveDeepLinkForSession,
  DUPLICATE_DEEP_LINK_WINDOW_MS,
} from '../navigation/deepLinks';

const SRC_ROOT = path.resolve(__dirname, '..');
const SAMPLE_TOKEN =
  '9635fbcb-e094-4452-b804-ad1e7fd7be99.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcde';

describe('Standalone Preview LAN HTTP, Production HTTPS & Config Error Handling', () => {
  const savedEnv: Record<string, string | undefined> = {};
  const trackedKeys = [
    'NODE_ENV',
    'EXPO_PUBLIC_API_URL',
    'EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP',
    'EXPO_PUBLIC_PREVIEW_LAN_HOST',
    'EXPO_PUBLIC_PREVIEW_LAN_PORT',
  ];
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    resetRefreshMutexForTests();
    for (const k of trackedKeys) {
      savedEnv[k] = process.env[k];
      delete (process.env as Record<string, string | undefined>)[k];
    }
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetRefreshMutexForTests();
    for (const k of trackedKeys) {
      if (savedEnv[k] !== undefined) {
        process.env[k] = savedEnv[k];
      } else {
        delete (process.env as Record<string, string | undefined>)[k];
      }
    }
  });

  describe('1. Preview-only LAN HTTP & Production HTTPS Enforcement', () => {
    it('allows explicit preview LAN HTTP ONLY when flag, RFC-1918 host, and port match exactly', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000/';
      process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP = 'true';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST = '192.168.100.19';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT = '3000';

      expect(getApiBaseUrl()).toBe('http://192.168.100.19:3000');

      const diag = getSanitizedApiConfigDiagnostic();
      expect(diag).toEqual({
        mode: 'preview_lan_http',
        protocol: 'http:',
        hasConfiguredUrl: true,
        previewLanHttpAllowed: true,
      });
    });

    it('rejects HTTP in production when preview opt-in flag is absent or false', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST = '192.168.100.19';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT = '3000';

      expect(() => getApiBaseUrl()).toThrow(ApiConfigurationError);
      expect(() => getApiBaseUrl()).toThrow(/must be configured and use the https:\/\/ protocol/);

      process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP = 'false';
      expect(() => getApiBaseUrl()).toThrow(ApiConfigurationError);
    });

    it('rejects public HTTP domains, public IPs, mismatched hosts, mismatched ports, missing ports, and malformed URLs', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP = 'true';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST = '192.168.100.19';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT = '3000';

      const invalidCases = [
        'http://api.rota.com:3000',
        'http://8.8.8.8:3000',
        'http://192.168.100.20:3000', // host mismatch
        'http://192.168.100.19:3001', // port mismatch
        'http://192.168.100.19', // missing explicit port
        'http://user:pass@192.168.100.19:3000', // credentials in URL
        'http://192.168.100.19:3000?foo=bar', // unexpected query
        'http://192.168.100.19:3000#frag', // unexpected hash
        'ftp://192.168.100.19:3000', // unsupported protocol
        'not-a-valid-url', // malformed
      ];

      for (const badUrl of invalidCases) {
        process.env.EXPO_PUBLIC_API_URL = badUrl;
        expect(() => getApiBaseUrl(), `Expected rejection for ${badUrl}`).toThrow(
          ApiConfigurationError
        );
      }

      // Public host configured in EXPO_PUBLIC_PREVIEW_LAN_HOST is also strictly rejected
      process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST = 'api.rota.com';
      process.env.EXPO_PUBLIC_API_URL = 'http://api.rota.com:3000';
      expect(resolvePreviewLanHttpConfig(process.env)).toBeNull();
      expect(() => getApiBaseUrl()).toThrow(ApiConfigurationError);
    });

    it('validates RFC-1918 private LAN hostnames and explicit ports strictly', () => {
      expect(isPrivateLanOrLocalHost('192.168.100.19')).toBe(true);
      expect(isPrivateLanOrLocalHost('10.0.2.2')).toBe(true);
      expect(isPrivateLanOrLocalHost('172.16.0.5')).toBe(true);
      expect(isPrivateLanOrLocalHost('172.31.255.1')).toBe(true);
      expect(isPrivateLanOrLocalHost('localhost')).toBe(true);
      expect(isPrivateLanOrLocalHost('127.0.0.1')).toBe(true);

      expect(isPrivateLanOrLocalHost('172.32.0.1')).toBe(false);
      expect(isPrivateLanOrLocalHost('8.8.8.8')).toBe(false);
      expect(isPrivateLanOrLocalHost('169.254.1.1')).toBe(false);
      expect(isPrivateLanOrLocalHost('010.0.0.1')).toBe(false);
      expect(isPrivateLanOrLocalHost('api.rota.com')).toBe(false);

      expect(isValidExplicitPort('3000')).toBe(true);
      expect(isValidExplicitPort('0')).toBe(false);
      expect(isValidExplicitPort('03000')).toBe(false);
      expect(isValidExplicitPort('70000')).toBe(false);
      expect(isValidExplicitPort('abc')).toBe(false);
    });

    it('enforces valid HTTPS in production builds and rejects malformed HTTPS URLs', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'https://api.rota.app/';
      expect(getApiBaseUrl()).toBe('https://api.rota.app');
      expect(getSanitizedApiConfigDiagnostic()).toEqual({
        mode: 'production_https',
        protocol: 'https:',
        hasConfiguredUrl: true,
        previewLanHttpAllowed: false,
      });

      process.env.EXPO_PUBLIC_API_URL = 'https://user:secret@api.rota.app';
      expect(() => getApiBaseUrl()).toThrow(ApiConfigurationError);
    });

    it('keeps Android network_security_config plugin strictly aligned with preview LAN host', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const plugin = require('../../plugins/withPreviewNetworkSecurityConfig.js');
      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'preview',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
          EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.19',
          EXPO_PUBLIC_API_URL: 'http://192.168.100.19:3000',
        })
      ).toBe('192.168.100.19');

      // Fail closed if JS preview host disagrees with Android cleartext host
      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'preview',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
          EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.20',
          EXPO_PUBLIC_API_URL: 'http://192.168.100.19:3000',
        })
      ).toBeNull();

      // Fail closed if EXPO_PUBLIC_API_URL host disagrees with Android cleartext host
      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'preview',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
          EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.19',
          EXPO_PUBLIC_API_URL: 'http://192.168.100.20:3000',
        })
      ).toBeNull();

      // Verify eas.json preview & production profiles
      const eas = JSON.parse(
        fs.readFileSync(path.resolve(SRC_ROOT, '../eas.json'), 'utf8')
      );
      expect(eas.build.preview.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP).toBe('true');
      expect(eas.build.preview.env.EXPO_PUBLIC_PREVIEW_LAN_HOST).toBe('192.168.100.19');
      expect(eas.build.preview.env.EXPO_PUBLIC_PREVIEW_LAN_PORT).toBe('3000');
      expect(eas.build.preview.env.ROTA_PREVIEW_CLEARTEXT_HOST).toBe('192.168.100.19');
      expect(eas.build.production.env?.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP).toBeUndefined();
      expect(eas.build.production.env?.EXPO_PUBLIC_PREVIEW_LAN_HOST).toBeUndefined();
      expect(eas.build.production.env?.EXPO_PUBLIC_PREVIEW_LAN_PORT).toBeUndefined();
      expect(eas.build.production.env?.ROTA_PREVIEW_CLEARTEXT_HOST).toBeUndefined();
    });
  });

  describe('2. Structured CONFIG_ERROR & Timeout Handling Across All API Services', () => {
    it('returns structured CONFIG_ERROR instead of throwing unhandled rejections across auth, invite, team, billing, refresh, and schedule APIs', async () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000'; // Missing preview flag -> ApiConfigurationError
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const [
        inviteRes,
        acceptRes,
        teamCreateRes,
        loginRes,
        registerRes,
        meRes,
        resetRes,
        teamDetailsRes,
        subRes,
        shiftsRes,
        upcomingRes,
        shiftDetailRes,
        createShiftRes,
        updateShiftRes,
        deleteShiftRes,
      ] = await Promise.all([
        previewInvite(SAMPLE_TOKEN),
        acceptInvite(SAMPLE_TOKEN),
        createTeam('Rota QA Team'),
        loginWithPassword({ email: 'a@b.com', password: 'Password1!', deviceId: 'dev-1' }),
        registerWithPassword({
          displayName: 'Test User',
          email: 'a@b.com',
          password: 'Password1!',
          confirmPassword: 'Password1!',
        }),
        fetchCurrentUserMe(),
        requestPasswordReset('a@b.com'),
        getTeamDetails('team-1'),
        fetchTeamSubscription('team-1'),
        fetchTeamShifts('team-1', new Date('2026-12-01T00:00:00Z'), new Date('2026-12-07T00:00:00Z')),
        fetchUpcomingShifts('team-1'),
        fetchShiftDetail('team-1', 'shift-1'),
        createShift(
          'team-1',
          {
            assigneeUserId: 'user-1',
            startsAt: '2026-12-10T09:00:00Z',
            endsAt: '2026-12-10T17:00:00Z',
          },
          null,
          { skipClientValidation: true }
        ),
        updateShift('team-1', 'shift-1', { version: 1 }, null, { skipClientValidation: true }),
        deleteShift('team-1', 'shift-1'),
      ]);

      expect(inviteRes.success).toBe(false);
      expect(inviteRes.error?.code).toBe('CONFIG_ERROR');
      expect(isTerminalInviteError(inviteRes.status, inviteRes.error?.code)).toBe(false);

      expect(acceptRes.success).toBe(false);
      expect(acceptRes.error?.code).toBe('CONFIG_ERROR');

      expect(teamCreateRes.success).toBe(false);
      expect(teamCreateRes.error?.code).toBe('CONFIG_ERROR');

      expect(loginRes.success).toBe(false);
      expect(loginRes.code).toBe('CONFIG_ERROR');

      expect(registerRes.success).toBe(false);
      expect(registerRes.code).toBe('CONFIG_ERROR');

      expect(meRes.success).toBe(false);
      expect(meRes.code).toBe('CONFIG_ERROR');

      expect(resetRes.success).toBe(false);
      expect(resetRes.code).toBe('CONFIG_ERROR');

      expect(teamDetailsRes.success).toBe(false);
      expect(teamDetailsRes.error?.code).toBe('CONFIG_ERROR');

      expect(subRes.success).toBe(false);
      expect(subRes.error?.code).toBe('CONFIG_ERROR');

      for (const sRes of [
        shiftsRes,
        upcomingRes,
        shiftDetailRes,
        createShiftRes,
        updateShiftRes,
        deleteShiftRes,
      ]) {
        expect(sRes.success).toBe(false);
        expect(sRes.error?.code).toBe('CONFIG_ERROR');
        expect(sRes.error?.isUnavailable).toBe(true);
      }

      // Single-flight refresh also returns structured CONFIG_ERROR without throwing
      registerSessionRefreshDelegate({
        getAccessToken: () => 'at-old',
        getRefreshToken: () => 'rt-old',
        getDeviceId: async () => 'dev-1',
        onTokensRefreshed: () => {},
        onSessionInvalidated: () => {},
      });
      const refreshRes = await refreshSessionSingleFlight();
      expect(refreshRes.success).toBe(false);
      expect(refreshRes.error?.code).toBe('CONFIG_ERROR');

      // Diagnostics never leak the raw invitation token or credentials
      const loggedText = warnSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(loggedText).not.toContain(SAMPLE_TOKEN);
      expect(loggedText).not.toContain('Password1!');
    });

    it('succeeds against preview LAN HTTP backend for invite, auth, team, billing, and schedule requests', async () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000';
      process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP = 'true';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST = '192.168.100.19';
      process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT = '3000';

      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/preview')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              teamName: 'Rota QA Team',
              role: 'STAFF',
              expiresAt: '2026-12-13T19:00:45.881Z',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ shifts: [], serverTime: '2026-12-07T00:00:00Z' }),
        };
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const previewRes = await previewInvite(SAMPLE_TOKEN);
      expect(previewRes.success).toBe(true);
      expect(previewRes.data?.teamName).toBe('Rota QA Team');
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        `http://192.168.100.19:3000/v1/invites/${encodeURIComponent(SAMPLE_TOKEN)}/preview`
      );

      const shiftsRes = await fetchUpcomingShifts('team-1', 'access-token');
      expect(shiftsRes.success).toBe(true);
      expect(fetchMock.mock.calls[1]?.[0]).toBe(
        'http://192.168.100.19:3000/v1/teams/team-1/me/shifts/upcoming'
      );
    });

    it('handles offline / timeout failures cleanly with recoverable NETWORK_ERROR', async () => {
      process.env.NODE_ENV = 'development';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000';

      // Simulate hung fetch aborted by AbortSignal timeout
      globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        });
      }) as unknown as typeof fetch;

      const res = await apiRequest('/v1/invites/test/preview', {
        auth: false,
        timeoutMs: 25,
      });
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe('NETWORK_ERROR');
      expect(res.error?.message).toContain('Request timed out after 25ms');
      expect(res.error?.isUnavailable).toBe(true);
    });
  });

  describe('3. Deterministic Cold-Start, Warm-Start, Repeated Links & Privacy-Safe Diagnostics', () => {
    it('deduplicates cold-start pre-routed initial URL against immediate useLinkingURL replay while permitting intentional reopen', () => {
      const guard = createDeepLinkDeliveryGuard(DUPLICATE_DEEP_LINK_WINDOW_MS);
      const url = `rota://invite/${SAMPLE_TOKEN}`;
      const ready = { isSessionRestoring: false, isNavigationReady: true };

      // Pre-mount cold-start routing records initial URL as handled at t=1000
      guard.markInitialHandled(url, 1000);

      // Immediate duplicate from ExpoLinking.useLinkingURL() or addEventListener('url') is suppressed
      expect(guard.receive(url, 'event', ready, 1100)).toEqual({ action: 'ignore_duplicate' });
      expect(guard.receive(url, 'initial', ready, 1200)).toEqual({ action: 'ignore_duplicate' });

      // Intentional warm-start re-tap after dedup window delivers cleanly
      expect(
        guard.receive(url, 'event', ready, 1000 + DUPLICATE_DEEP_LINK_WINDOW_MS + 50)
      ).toEqual({ action: 'deliver', url });
    });

    it('requeues URL cleanly if navigationRef is not ready and delivers once ready', () => {
      const guard = createDeepLinkDeliveryGuard(DUPLICATE_DEEP_LINK_WINDOW_MS);
      const url = `rota://invite/${SAMPLE_TOKEN}`;
      const ready = { isSessionRestoring: false, isNavigationReady: true };

      expect(guard.receive(url, 'event', ready, 1000)).toEqual({ action: 'deliver', url });
      guard.requeue(url);
      expect(guard.getPendingUrl()).toBe(url);

      // Next flush delivers cleanly without being treated as a duplicate
      expect(guard.flush(ready, 1050)).toBe(url);
      expect(guard.getPendingUrl()).toBeNull();
    });

    it('handles manual entry, invalid links, expired invites, and auth-state routing cleanly', () => {
      const fullLink = `http://192.168.100.19:3000/i#${SAMPLE_TOKEN}`;
      expect(extractInviteToken(fullLink)).toEqual({
        valid: true,
        token: SAMPLE_TOKEN,
        source: 'url',
      });
      expect(extractInviteToken('https://example.com/not-an-invite').valid).toBe(false);
      expect(isTerminalInviteError(410, 'INVITE_EXPIRED')).toBe(true);
      expect(isTerminalInviteError(404, 'INVITE_NOT_FOUND')).toBe(true);
      expect(isTerminalInviteError(undefined, 'NETWORK_ERROR')).toBe(false);
      expect(isTerminalInviteError(undefined, 'CONFIG_ERROR')).toBe(false);

      const parsed = parseDeepLink(`rota://invite/${SAMPLE_TOKEN}`)!;
      expect(
        resolveDeepLinkForSession(parsed, {
          isAuthenticated: false,
          activeTeamId: null,
          activeRole: null,
        })
      ).toEqual({
        screen: 'invite_landing',
        token: SAMPLE_TOKEN,
        persistPendingInvite: SAMPLE_TOKEN,
      });
    });

    it('emits privacy-safe diagnostics with zero raw tokens or secrets', () => {
      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
      logSafeDeepLinkEvent('cold_start_prepared', {
        source: 'initial',
        screen: 'invite_landing',
        url: `rota://invite/${SAMPLE_TOKEN}`,
      });
      expect(infoSpy).toHaveBeenCalledTimes(1);
      const msg = String(infoSpy.mock.calls[0]?.[0] ?? '');
      expect(msg).toContain('[ROTA_LINK]');
      expect(msg).toContain('screen=invite_landing');
      expect(msg).toContain('[REDACTED]');
      expect(msg).not.toContain(SAMPLE_TOKEN);
      expect(msg).not.toContain('aBcDeFgHiJkLmNoPqRsTuVwXyZ');
    });

    it('verifies AuthContext preserves routeTokens.inviteToken on syncNavigatorState, AppNavigator gates initial mount, and R8 keeps Expo linking listeners', () => {
      const authSrc = fs.readFileSync(path.join(SRC_ROOT, 'context/AuthContext.tsx'), 'utf8');
      expect(authSrc).toContain('setRouteTokens((prev) => ({');
      expect(authSrc).toContain('...prev,');

      const navSrc = fs.readFileSync(path.join(SRC_ROOT, 'navigation/AppNavigator.tsx'), 'utf8');
      expect(navSrc).toContain('resolveNativeInitialUrl');
      expect(navSrc).toContain('isInitialUrlProbed');
      expect(navSrc).toContain('isColdStartRoutingApplied');
      expect(navSrc).toContain('pendingInitialClearScreenRef');
      expect(navSrc).toContain('deepLinkGuardRef.current.markInitialHandled');
      expect(navSrc).toContain('deepLinkGuardRef.current.requeue');

      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const optPlugin = require('../../plugins/withAndroidReleaseOptimizations.js');
      const proguard = optPlugin.appendProguardRulesIdempotent('');
      expect(proguard).toContain('-keep class expo.modules.ExpoModulesPackageList { *; }');
      expect(proguard).toContain('-keep class expo.modules.linking.** { *; }');
      expect(proguard).toContain(
        '-keep class * implements expo.modules.core.interfaces.ReactActivityLifecycleListener { *; }'
      );
      // Release size optimisations remain fully enabled
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['android.enableMinifyInReleaseBuilds']).toBe('true');
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['android.enableShrinkResourcesInReleaseBuilds']).toBe('true');
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['expo.useLegacyPackaging']).toBe('true');
    });
  });

  describe('4. Screen Audit: Guaranteed Loading-State Cleanup (try / finally) Across All Audited Screens', () => {
    it('guarantees finally-block cleanup on InviteLandingScreen and all audited API-dependent screens', () => {
      const auditedScreens: Array<{ file: string; setters: string[] }> = [
        { file: 'InviteLandingScreen.tsx', setters: ['setIsLoadingPreview(false)', 'setIsAccepting(false)'] },
        { file: 'SignInScreen.tsx', setters: ['setIsLoading(false)'] },
        { file: 'RegisterScreen.tsx', setters: ['setIsLoading(false)'] },
        { file: 'ForgotPasswordScreen.tsx', setters: ['setIsLoading(false)'] },
        { file: 'ResetPasswordScreen.tsx', setters: ['setIsLoading(false)', 'setIsResending(false)'] },
        { file: 'EmailVerificationPendingScreen.tsx', setters: ['setIsVerifying(false)', 'setIsResending(false)'] },
        { file: 'CompleteProfileScreen.tsx', setters: ['setIsLoading(false)'] },
        { file: 'CreateTeamScreen.tsx', setters: ['setIsSubmitting(false)'] },
        { file: 'CreateEditShiftScreen.tsx', setters: ['setIsReloadingLatest(false)', 'setIsSubmitting(false)'] },
        { file: 'ShiftDetailScreen.tsx', setters: ['setIsDeleting(false)'] },
        { file: 'SettingsScreen.tsx', setters: ['setIsLoggingOut(false)'] },
      ];

      for (const { file, setters } of auditedScreens) {
        const src = fs.readFileSync(path.join(SRC_ROOT, 'screens', file), 'utf8');
        expect(src, `${file} must use finally blocks for loading cleanup`).toContain('finally {');
        for (const setter of setters) {
          expect(src, `${file} must reset ${setter}`).toContain(setter);
        }
      }

      // InviteLandingScreen also offers retry action on recoverable errors
      const inviteSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/InviteLandingScreen.tsx'),
        'utf8'
      );
      expect(inviteSrc).toContain('actionLabel={!preview && inviteToken.trim() ? strings.common.retry : undefined}');
    });
  });

  describe('5. Expo Babel Release-Transform Inlining & Isolated Hermes Runtime Verification', () => {
    const mobileRoot = path.resolve(SRC_ROOT, '..');
    const nodeRequire = createRequire(__filename);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const babel = nodeRequire('@babel/core') as {
      transformFileSync: (
        filename: string,
        opts: Record<string, unknown>
      ) => { code?: string | null } | null;
    };

    function transformAndRunInHermesLikeSandbox(
      relativeFile: string,
      buildEnv: Record<string, string | undefined>
    ): { code: string; exports: Record<string, any> } {
      const envBackup: Record<string, string | undefined> = {};
      const allKeys = new Set([
        'NODE_ENV',
        'EXPO_PUBLIC_API_URL',
        'EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP',
        'EXPO_PUBLIC_PREVIEW_LAN_HOST',
        'EXPO_PUBLIC_PREVIEW_LAN_PORT',
        'EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID',
        'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID',
        'EXPO_PUBLIC_GOOGLE_CLIENT_ID',
        'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID',
        ...Object.keys(buildEnv),
      ]);

      for (const k of allKeys) {
        envBackup[k] = process.env[k];
        if (k in buildEnv && buildEnv[k] !== undefined) {
          process.env[k] = buildEnv[k];
        } else {
          delete (process.env as Record<string, string | undefined>)[k];
        }
      }

      let code: string;
      try {
        const filePath = path.join(SRC_ROOT, relativeFile);
        const transformed = babel.transformFileSync(filePath, {
          cwd: mobileRoot,
          filename: filePath,
          caller: {
            name: 'metro',
            platform: 'android',
            isDev: false,
            isServer: false,
            bundler: 'metro',
          },
        });
        code = transformed?.code ?? '';
      } finally {
        for (const k of allKeys) {
          if (envBackup[k] !== undefined) {
            process.env[k] = envBackup[k];
          } else {
            delete (process.env as Record<string, string | undefined>)[k];
          }
        }
      }

      const mod = { exports: {} as Record<string, any> };
      const sandboxRequire = (id: string) => {
        if (id === 'react-native') {
          return { Platform: { OS: 'android' } };
        }
        if (id === 'react-native-nitro-google-signin') {
          return {
            GoogleOneTapSignIn: {
              configure: () => {},
              signIn: async () => ({}),
              signOut: async () => {},
            },
          };
        }
        return nodeRequire(id);
      };

      // Simulate standalone Android Hermes runtime: process.env has ZERO EXPO_PUBLIC_* keys.
      const sandbox = {
        module: mod,
        exports: mod.exports,
        require: sandboxRequire,
        process: { env: { NODE_ENV: 'production' } },
        URL,
        console,
      };
      vm.runInNewContext(code, sandbox, { filename: relativeFile });
      return { code, exports: mod.exports };
    }

    it('inlines preview LAN HTTP flags in apiConfig.ts and resolves exact preview host/port with empty runtime process.env', () => {
      const eas = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8'));
      const { code, exports: apiConfigMod } = transformAndRunInHermesLikeSandbox(
        'services/apiConfig.ts',
        {
          NODE_ENV: 'production',
          ...eas.build.preview.env,
        }
      );

      // Verify static literals were inlined by babel-preset-expo
      expect(code).toContain('allowPreviewLanHttp:"true"');
      expect(code).toContain('previewLanHost:"192.168.100.19"');
      expect(code).toContain('previewLanPort:"3000"');

      // Execute inside isolated Hermes-like sandbox (no EXPO_PUBLIC_* on runtime process.env)
      expect(apiConfigMod.getApiBaseUrl()).toBe('http://192.168.100.19:3000');
      expect(apiConfigMod.getSanitizedApiConfigDiagnostic()).toEqual({
        mode: 'preview_lan_http',
        protocol: 'http:',
        hasConfiguredUrl: true,
        previewLanHttpAllowed: true,
      });
    }, 60_000);

    it('strictly enforces HTTPS in production Babel release builds and rejects HTTP, mismatched hosts, and mismatched ports', () => {
      // Production HTTPS build succeeds
      const prodHttps = transformAndRunInHermesLikeSandbox('services/apiConfig.ts', {
        NODE_ENV: 'production',
        EXPO_PUBLIC_API_URL: 'https://api.rota.app',
      });
      expect(prodHttps.exports.getApiBaseUrl()).toBe('https://api.rota.app');
      expect(prodHttps.exports.getSanitizedApiConfigDiagnostic()).toEqual({
        mode: 'production_https',
        protocol: 'https:',
        hasConfiguredUrl: true,
        previewLanHttpAllowed: false,
      });

      // Production HTTP without preview flags MUST fail
      const prodHttp = transformAndRunInHermesLikeSandbox('services/apiConfig.ts', {
        NODE_ENV: 'production',
        EXPO_PUBLIC_API_URL: 'http://192.168.100.19:3000',
      });
      expect(() => prodHttp.exports.getApiBaseUrl()).toThrow(/must be configured and use the https:\/\/ protocol/);

      // Public HTTP host even with preview flag MUST fail
      const publicHttp = transformAndRunInHermesLikeSandbox('services/apiConfig.ts', {
        NODE_ENV: 'production',
        EXPO_PUBLIC_API_URL: 'http://api.rota.com:3000',
        EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP: 'true',
        EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.19',
        EXPO_PUBLIC_PREVIEW_LAN_PORT: '3000',
      });
      expect(() => publicHttp.exports.getApiBaseUrl()).toThrow(/non-private HTTP host rejected/);

      // Mismatched preview host MUST fail
      const hostMismatch = transformAndRunInHermesLikeSandbox('services/apiConfig.ts', {
        NODE_ENV: 'production',
        EXPO_PUBLIC_API_URL: 'http://192.168.100.20:3000',
        EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP: 'true',
        EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.19',
        EXPO_PUBLIC_PREVIEW_LAN_PORT: '3000',
      });
      expect(() => hostMismatch.exports.getApiBaseUrl()).toThrow(/preview LAN host mismatch/);

      // Mismatched preview port MUST fail
      const portMismatch = transformAndRunInHermesLikeSandbox('services/apiConfig.ts', {
        NODE_ENV: 'production',
        EXPO_PUBLIC_API_URL: 'http://192.168.100.19:3001',
        EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP: 'true',
        EXPO_PUBLIC_PREVIEW_LAN_HOST: '192.168.100.19',
        EXPO_PUBLIC_PREVIEW_LAN_PORT: '3000',
      });
      expect(() => portMismatch.exports.getApiBaseUrl()).toThrow(/preview LAN port mismatch/);
    });

    it('inlines public Google OAuth client IDs in googleAuth.ts without exposing secrets', () => {
      const eas = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'eas.json'), 'utf8'));
      const { code, exports: googleAuthMod } = transformAndRunInHermesLikeSandbox(
        'services/googleAuth.ts',
        {
          NODE_ENV: 'production',
          ...eas.build.preview.env,
        }
      );

      expect(code).not.toContain('process.env[');
      expect(code).not.toContain('FLW_SECRET_KEY');
      expect(code).not.toContain('GMAIL_CLIENT_SECRET');

      const config = googleAuthMod.getGoogleOAuthConfig();
      expect(config.androidClientId).toBe(eas.build.preview.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID);
      expect(config.webClientId).toBe(eas.build.preview.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID);
      expect(googleAuthMod.isGoogleAuthConfigured(undefined, 'android')).toBe(true);
    });

    it('guards the entire mobile source tree against dynamic process.env[key] or un-inlinable EXPO_PUBLIC_* reads', () => {
      function walkSrc(dir: string, out: string[] = []): string[] {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walkSrc(full, out);
          else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
        }
        return out;
      }

      const files = walkSrc(SRC_ROOT);
      const violations: string[] = [];

      for (const file of files) {
        const rel = path.relative(SRC_ROOT, file);
        const content = fs.readFileSync(file, 'utf8');
        if (/process\.env\s*\[/.test(content)) {
          violations.push(`${rel}: dynamic process.env[...] bracket lookup`);
        }
        if (/const\s*\{[^}]*EXPO_PUBLIC_[^}]*\}\s*=\s*process\.env/.test(content)) {
          violations.push(`${rel}: destructuring EXPO_PUBLIC_* from process.env`);
        }
      }

      expect(violations).toEqual([]);
    });
  });
});
