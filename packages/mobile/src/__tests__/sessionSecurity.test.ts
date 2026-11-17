/**
 * Rota Mobile — Session Security, Single-Flight Refresh & API Contract Tests (Phase 2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-006..011, Section 10 & 13
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
  getOrCreateDeviceId,
  saveSessionTokens,
  saveSessionMetadata,
  loadStoredSession,
  clearSessionStorage,
  savePendingInviteToken,
  loadPendingInviteToken,
} from '../services/sessionStorage';
import {
  apiRequest,
  registerSessionRefreshDelegate,
  resetRefreshMutexForTests,
  parseStructuredErrorResponse,
} from '../services/apiClient';
import {
  loginWithPassword,
  registerWithPassword,
  logoutSession,
  logoutAllSessions,
  fetchCurrentUserMe,
} from '../services/authApi';
import {
  previewInvite,
  acceptInvite,
  createTeam,
} from '../services/onboardingApi';
import { appQueryClient } from '../state/queryClient';
import { useAppStore } from '../state/appStore';

const MOBILE_ROOT = path.resolve(__dirname, '../..');
const SRC_ROOT = path.resolve(__dirname, '..');

function walkAllSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      results.push(...walkAllSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Phase 2: SecureStore Session, Refresh Mutex & Backend Contract Reconciliation', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    resetRefreshMutexForTests();
    setSecureStoreDriver(createInMemorySecureDriver());
    appQueryClient.clear();
    useAppStore.getState().resetTransientState();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetRefreshMutexForTests();
    setSecureStoreDriver(null);
  });

  describe('1. SecureStore Persistence, Device ID & AC-AUTH-4 AsyncStorage Prohibition', () => {
    it('generates and persists a single UUID deviceId across reads', async () => {
      const firstId = await getOrCreateDeviceId();
      const secondId = await getOrCreateDeviceId();

      expect(firstId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/i);
      expect(secondId).toBe(firstId);
    });

    it('persists session tokens & metadata and wipes everything on clearSessionStorage()', async () => {
      const deviceId = await getOrCreateDeviceId();
      await saveSessionTokens('access-abc', 'refresh-xyz-123456789012345678901234567890');
      await saveSessionMetadata({
        user: {
          id: 'u-1',
          email: 'owner@bistro.com',
          displayName: 'Alex Owner',
          emailVerified: true,
        },
        teams: [
          {
            teamId: 'team-1',
            teamName: 'Bistro One',
            role: 'Owner',
            accessState: 'ACTIVE',
            status: 'active',
          },
        ],
        activeTeamId: 'team-1',
      });
      await savePendingInviteToken('team-1.secret1234');

      const restored = await loadStoredSession();
      expect(restored.accessToken).toBe('access-abc');
      expect(restored.refreshToken).toBe('refresh-xyz-123456789012345678901234567890');
      expect(restored.user?.email).toBe('owner@bistro.com');
      expect(restored.teams).toHaveLength(1);
      expect(restored.teams[0].role).toBe('Owner');
      expect(restored.activeTeamId).toBe('team-1');
      expect(await loadPendingInviteToken()).toBe('team-1.secret1234');

      await clearSessionStorage();
      await savePendingInviteToken(null);

      const cleared = await loadStoredSession();
      expect(cleared.accessToken).toBeNull();
      expect(cleared.refreshToken).toBeNull();
      expect(cleared.user).toBeNull();
      expect(cleared.teams).toEqual([]);
      expect(cleared.activeTeamId).toBeNull();
      expect(await loadPendingInviteToken()).toBeNull();
      // Device ID remains stable on same device across sessions unless explicitly cleared
      expect(await getOrCreateDeviceId()).toBe(deviceId);
    });

    it('confirms ZERO AsyncStorage imports or token operations anywhere in mobile source (AC-AUTH-4)', () => {
      const files = [path.join(MOBILE_ROOT, 'App.tsx'), ...walkAllSourceFiles(SRC_ROOT)];
      const offending: string[] = [];

      for (const file of files) {
        const codeOnly = fs
          .readFileSync(file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/(^|\s)\/\/.*$/gm, '');
        if (/\bAsyncStorage\b|@react-native-async-storage\/async-storage/.test(codeOnly)) {
          offending.push(path.relative(MOBILE_ROOT, file));
        }
      }

      expect(offending).toEqual([]);
    });
  });

  describe('2. Single-Flight Refresh Mutex & Concurrent Token Rotation (FR-008, FR-009)', () => {
    it('shares one POST /v1/auth/refresh flight across 5 concurrent 401 TOKEN_EXPIRED requests and retries cleanly', async () => {
      let currentAccess = 'expired-access-token';
      let currentRefresh = 'valid_refresh_token_32_characters_long_0001';
      let invalidatedReason: string | null = null;

      registerSessionRefreshDelegate({
        getAccessToken: () => currentAccess,
        getRefreshToken: () => currentRefresh,
        getDeviceId: async () => 'device-uuid-1234',
        onTokensRefreshed: async ({ accessToken, refreshToken }) => {
          currentAccess = accessToken;
          currentRefresh = refreshToken;
          await saveSessionTokens(accessToken, refreshToken);
        },
        onSessionInvalidated: async (reason) => {
          invalidatedReason = reason;
          await clearSessionStorage();
        },
      });

      let refreshCalls = 0;
      let protectedCallsWithNewToken = 0;

      globalThis.fetch = vi.fn(async (input, init) => {
        const url = String(input);
        if (url.endsWith('/v1/auth/refresh')) {
          refreshCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              accessToken: 'fresh-access-token',
              refreshToken: 'rotated_refresh_token_32_characters_long_0002',
            }),
          } as Response;
        }

        const authHeader = (init?.headers as Record<string, string>)?.['Authorization'];
        if (authHeader === 'Bearer fresh-access-token') {
          protectedCallsWithNewToken += 1;
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({ ok: true }),
          } as Response;
        }

        return {
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: 'TOKEN_EXPIRED',
            message: 'Access token has expired',
          }),
        } as Response;
      });

      // Fire 5 concurrent authorized requests while token is expired
      const results = await Promise.all([
        apiRequest('/v1/teams/t1/shifts'),
        apiRequest('/v1/teams/t1/shifts'),
        apiRequest('/v1/teams/t1/shifts'),
        apiRequest('/v1/teams/t1/shifts'),
        apiRequest('/v1/teams/t1/shifts'),
      ]);

      expect(results.every((r) => r.success)).toBe(true);
      expect(refreshCalls).toBe(1); // Single flight invariant enforced
      expect(protectedCallsWithNewToken).toBe(5);
      expect(invalidatedReason).toBeNull();
      expect(currentAccess).toBe('fresh-access-token');
      expect(currentRefresh).toBe('rotated_refresh_token_32_characters_long_0002');
      const stored = await loadStoredSession();
      expect(stored.refreshToken).toBe('rotated_refresh_token_32_characters_long_0002');
    });

    it('immediately wipes SecureStore session when refresh detects REFRESH_REUSED (401)', async () => {
      await saveSessionTokens('old-access', 'reused_refresh_token_32_characters_long_000');
      let invalidatedReason: string | null = null;

      registerSessionRefreshDelegate({
        getAccessToken: () => 'old-access',
        getRefreshToken: () => 'reused_refresh_token_32_characters_long_000',
        getDeviceId: async () => 'device-uuid-1234',
        onTokensRefreshed: async () => {},
        onSessionInvalidated: async (reason) => {
          invalidatedReason = reason;
          await clearSessionStorage();
          useAppStore.getState().setSessionNotice('Session revoked for security.');
        },
      });

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url.endsWith('/v1/auth/refresh')) {
          return {
            ok: false,
            status: 401,
            headers: new Headers(),
            json: async () => ({
              error: 'REFRESH_REUSED',
              message: 'Refresh token reuse detected. All sessions in this token family have been revoked.',
            }),
          } as Response;
        }
        return {
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({ error: 'TOKEN_EXPIRED', message: 'Expired' }),
        } as Response;
      });

      const res = await apiRequest('/v1/teams/t1/shifts');
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe('REFRESH_REUSED');
      expect(invalidatedReason).toBe('REFRESH_REUSED');

      const stored = await loadStoredSession();
      expect(stored.accessToken).toBeNull();
      expect(stored.refreshToken).toBeNull();
      expect(useAppStore.getState().sessionNotice).toBe('Session revoked for security.');
    });
  });

  describe('3. Structured Error Parsing, Auth Payloads & Logout Endpoints', () => {
    it('parses flat Express errors, nested PRD §13.1 errors, Zod fieldErrors, and Retry-After headers', () => {
      const flatZod = parseStructuredErrorResponse(
        {
          error: 'VALIDATION_ERROR',
          message: 'Invalid email address',
          details: [{ path: ['email'], message: 'Invalid email address' }],
        },
        400
      );
      expect(flatZod.code).toBe('VALIDATION_ERROR');
      expect(flatZod.fieldErrors).toEqual({ email: 'Invalid email address' });

      const headers = new Headers({ 'Retry-After': '45', 'X-Request-Id': 'req_abc123' });
      const nestedRate = parseStructuredErrorResponse(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Rate limit exceeded',
            requestId: 'req_abc123',
          },
        },
        429,
        { headers, wasJson: true }
      );
      expect(nestedRate.code).toBe('RATE_LIMITED');
      expect(nestedRate.retryAfterSeconds).toBe(45);
      expect(nestedRate.requestId).toBe('req_abc123');
    });

    it('reconciles loginWithPassword and registerWithPassword payloads and normalizes server Title-Case roles', async () => {
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url.endsWith('/v1/auth/login')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              user: { id: 'u1', email: 'jane@cafe.com', displayName: 'Jane Doe', emailVerified: false },
              accessToken: 'jwt-access',
              refreshToken: 'refresh_token_123456789012345678901234',
              teams: [{ teamId: 't1', teamName: 'Luna Cafe', role: 'Owner' }],
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 201,
          headers: new Headers(),
          json: async () => ({
            user: { id: 'u2', email: 'new@cafe.com', displayName: 'New Staff', emailVerified: false },
            accessToken: 'jwt-access-2',
            refreshToken: 'refresh_token_223456789012345678901234',
            teams: [],
          }),
        } as Response;
      });

      const loginRes = await loginWithPassword({
        email: '  Jane@Cafe.com ',
        password: 'Password123!',
        deviceId: 'uuid-123',
      });
      expect(loginRes.success).toBe(true);
      expect(loginRes.data?.teams[0].role).toBe('Owner');

      const regRes = await registerWithPassword({
        displayName: '  New Staff  ',
        email: 'NEW@cafe.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
      expect(regRes.success).toBe(true);
      const regCallBody = JSON.parse(String((globalThis.fetch as any).mock.calls[1][1].body));
      expect(regCallBody).toEqual({
        displayName: 'New Staff',
        email: 'new@cafe.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    });

    it('sends Bearer authorization on /v1/auth/logout and /v1/auth/logout-all', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        headers: new Headers(),
      } as Response);

      const res1 = await logoutSession('token-123', 'refresh-456');
      expect(res1.success).toBe(true);
      const [url1, init1] = (globalThis.fetch as any).mock.calls[0];
      expect(url1).toContain('/v1/auth/logout');
      expect(init1.headers['Authorization']).toBe('Bearer token-123');

      const res2 = await logoutAllSessions('token-123');
      expect(res2.success).toBe(true);
      const [url2, init2] = (globalThis.fetch as any).mock.calls[1];
      expect(url2).toContain('/v1/auth/logout-all');
      expect(init2.headers['Authorization']).toBe('Bearer token-123');
    });
  });

  describe('4. Honest Reporting of Unmounted Backend Endpoints (Onboarding & /v1/me)', () => {
    it('detects Express non-JSON 404 routes as ENDPOINT_UNAVAILABLE without faking team or invite success', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers({ 'content-type': 'text/html' }),
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      } as unknown as Response);

      const meRes = await fetchCurrentUserMe();
      expect(meRes.success).toBe(false);
      expect(meRes.code).toBe('ENDPOINT_UNAVAILABLE');
      expect(meRes.isEndpointUnavailable).toBe(true);

      const createRes = await createTeam('Bluefin Kitchen');
      expect(createRes.success).toBe(false);
      expect(createRes.error?.code).toBe('ENDPOINT_UNAVAILABLE');
      expect(createRes.error?.isEndpointUnavailable).toBe(true);
      expect(createRes.error?.message).toContain('POST /v1/teams');

      const previewRes = await previewInvite('team123.secretToken');
      expect(previewRes.success).toBe(false);
      expect(previewRes.error?.code).toBe('ENDPOINT_UNAVAILABLE');
      expect(previewRes.error?.message).toContain('GET /v1/invites/:token/preview');

      const acceptRes = await acceptInvite('team123.secretToken');
      expect(acceptRes.success).toBe(false);
      expect(acceptRes.error?.code).toBe('ENDPOINT_UNAVAILABLE');
      expect(acceptRes.error?.message).toContain('POST /v1/invites/accept');
    });

    it('handles invite failure statuses (410 INVITE_UNAVAILABLE, 403 INVITE_EMAIL_MISMATCH, 409 SEAT_LIMIT_REACHED)', async () => {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 410,
          headers: new Headers(),
          json: async () => ({ error: 'INVITE_UNAVAILABLE', message: 'Invite has expired' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: false,
          status: 403,
          headers: new Headers(),
          json: async () => ({ error: 'INVITE_EMAIL_MISMATCH', message: 'Email does not match invite' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: false,
          status: 409,
          headers: new Headers(),
          json: async () => ({ error: 'SEAT_LIMIT_REACHED', message: 'Plan has no free seats' }),
        } as Response);

      const previewExpired = await previewInvite('team123.expired');
      expect(previewExpired.success).toBe(false);
      expect(previewExpired.error?.code).toBe('INVITE_UNAVAILABLE');

      const mismatch = await acceptInvite('team123.wrongEmail');
      expect(mismatch.success).toBe(false);
      expect(mismatch.error?.code).toBe('INVITE_EMAIL_MISMATCH');

      const seatFull = await acceptInvite('team123.seatFull');
      expect(seatFull.success).toBe(false);
      expect(seatFull.error?.code).toBe('SEAT_LIMIT_REACHED');
    });
  });
});

