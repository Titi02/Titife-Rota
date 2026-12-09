import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  apiRequest,
  getServerWakeupState,
  subscribeServerWakeupState,
  setServerWakeupState,
  warmUpBackendServer,
  isIdempotentRetryableMethod,
  resetRefreshMutexForTests,
} from '../services/apiClient';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const previewNetSecPlugin = require('../../plugins/withPreviewNetworkSecurityConfig');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const androidReleaseOptPlugin = require('../../plugins/withAndroidReleaseOptimizations');

describe('Cloud Cold-Start Resilience & Dedicated HTTPS Beta APK Profile', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'production',
      EXPO_PUBLIC_API_URL: 'https://rota-api.onrender.com',
    };
    resetRefreshMutexForTests();
    setServerWakeupState(false);
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    resetRefreshMutexForTests();
    setServerWakeupState(false);
    vi.restoreAllMocks();
  });

  describe('1. Bounded Cold-Start Retries (Strictly Idempotent GET Only)', () => {
    it('classifies only GET and HEAD as safe idempotent retryable methods', () => {
      expect(isIdempotentRetryableMethod('GET')).toBe(true);
      expect(isIdempotentRetryableMethod('HEAD')).toBe(true);
      expect(isIdempotentRetryableMethod('POST')).toBe(false);
      expect(isIdempotentRetryableMethod('PATCH')).toBe(false);
      expect(isIdempotentRetryableMethod('PUT')).toBe(false);
      expect(isIdempotentRetryableMethod('DELETE')).toBe(false);
    });

    it('retries idempotent GET up to 2 times on Render 503/timeout wake-up and updates wakeup banner state', async () => {
      const observedStates: boolean[] = [];
      const unsub = subscribeServerWakeupState((s) => observedStates.push(s.isWaking));

      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('Request timed out after 15000ms'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'SERVICE_UNAVAILABLE' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      global.fetch = fetchMock as any;

      const res = await apiRequest<{ ok: boolean }>('/v1/plans', {
        method: 'GET',
        auth: false,
        retryDelaysMs: [0, 0],
      });

      unsub();

      expect(res.success).toBe(true);
      expect(res.data).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(observedStates).toContain(true);
      expect(getServerWakeupState().isWaking).toBe(false);
    });

    it('NEVER automatically retries non-idempotent POST/PATCH/DELETE on timeout or 503', async () => {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'] as const) {
        const fetchMock = vi
          .fn()
          .mockRejectedValueOnce(new Error('Request timed out after 35000ms'));
        global.fetch = fetchMock as any;

        const res = await apiRequest('/v1/teams/team-1/shifts', {
          method,
          auth: false,
          body: { title: 'Test' },
          retryDelaysMs: [0, 0],
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(res.success).toBe(false);
        expect(res.error?.code).toBe('NETWORK_ERROR');
        expect(res.error?.message).toContain('waking up');
        expect(getServerWakeupState().isWaking).toBe(false);
      }
    });

    it('does NOT retry GET on 4xx client errors or 500 application errors', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'NOT_FOUND', message: 'Missing' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      global.fetch = fetchMock as any;

      const res = await apiRequest('/v1/teams/missing', {
        method: 'GET',
        auth: false,
        retryDelaysMs: [0, 0],
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe('NOT_FOUND');
    });

    it('warmUpBackendServer pings GET /healthz for HTTPS production URLs and skips HTTP LAN URLs', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response('{"status":"ok"}', { status: 200 }));
      global.fetch = fetchMock as any;

      const httpsWarmed = await warmUpBackendServer();
      expect(httpsWarmed).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('https://rota-api.onrender.com/healthz');

      process.env.NODE_ENV = 'development';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.100.19:3000';
      const lanWarmed = await warmUpBackendServer();
      expect(lanWarmed).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('2. Dedicated HTTPS Cloud Beta APK Profile (eas.json)', () => {
    it('defines beta standalone APK profile with strict HTTPS, Google OAuth IDs, and zero LAN/cleartext vars', () => {
      const easPath = path.resolve(__dirname, '../../eas.json');
      const eas = JSON.parse(fs.readFileSync(easPath, 'utf8'));
      const beta = eas.build.beta;

      expect(beta).toBeDefined();
      expect(beta.distribution).toBe('internal');
      expect(beta.developmentClient).toBeUndefined();
      expect(beta.android?.buildType).toBe('apk');
      expect(beta.env.EXPO_PUBLIC_API_URL).toMatch(/^https:\/\//);
      expect(beta.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID).toContain('.apps.googleusercontent.com');
      expect(beta.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID).toContain('.apps.googleusercontent.com');

      // Zero LAN / cleartext escape hatches allowed in beta profile
      expect(beta.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP).toBeUndefined();
      expect(beta.env.EXPO_PUBLIC_PREVIEW_LAN_HOST).toBeUndefined();
      expect(beta.env.EXPO_PUBLIC_PREVIEW_LAN_PORT).toBeUndefined();
      expect(beta.env.ROTA_PREVIEW_CLEARTEXT_HOST).toBeUndefined();
    });

    it('guarantees preview network security config is a complete no-op for beta & production builds', () => {
      const betaHost = previewNetSecPlugin.resolvePreviewCleartextHost({
        EAS_BUILD_PROFILE: 'beta',
        ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
        EXPO_PUBLIC_API_URL: 'https://rota-api.onrender.com',
      });
      expect(betaHost).toBeNull();

      const props = androidReleaseOptPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES;
      expect(props.reactNativeArchitectures).toBe('arm64-v8a,armeabi-v7a');
      expect(props['android.enableMinifyInReleaseBuilds']).toBe('true');
      expect(props['android.enableShrinkResourcesInReleaseBuilds']).toBe('true');
      expect(props['expo.useLegacyPackaging']).toBe('true');
    });
  });
});
