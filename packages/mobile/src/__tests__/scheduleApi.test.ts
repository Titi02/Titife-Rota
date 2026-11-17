/**
 * Unit & Integration Tests: Mobile Schedule API Client & Validation (Phase 2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4, Section 10.1 & Section 12
 * Rules:
 * - Tests createShift, updateShift, deleteShift, fetchShiftDetail, fetchTeamShifts, fetchUpcomingShifts.
 * - Verifies Bearer token headers and authorization mechanisms.
 * - Verifies client-side validation rejection prior to network dispatch.
 * - Verifies HTTP error translation: SHIFT_OVERLAP, STALE_VERSION, TEAM_RESTRICTED,
 *   ASSIGNEE_NOT_MEMBER, SHIFT_IN_PAST, SHIFT_NOT_FOUND, NETWORK_ERROR.
 * - Strictly verifies: Never display false success on failure.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  fetchTeamShifts,
  fetchUpcomingShifts,
  fetchShiftDetail,
  createShift,
  updateShift,
  deleteShift,
  setAuthTokenGetter,
  buildHeaders,
  parseApiError,
} from '../services/scheduleApi';
import { Shift, CreateShiftInput, UpdateShiftInput } from '../types/schedule';

describe('Mobile Schedule API Client & Validation (Phase 2)', () => {
  const originalFetch = global.fetch;
  const mockTeamId = '00000000-0000-4000-8000-000000000001';
  const mockShiftId = '00000000-0000-4000-8000-000000000099';
  const mockToken = 'mock-jwt-access-token-12345';

  beforeEach(() => {
    vi.restoreAllMocks();
    setAuthTokenGetter(null);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    setAuthTokenGetter(null);
  });

  describe('1. Authentication Headers & Token Propagation', () => {
    it('attaches Bearer token passed explicitly as argument', () => {
      const headers = buildHeaders(mockToken);
      expect(headers['Authorization']).toBe(`Bearer ${mockToken}`);
      expect(headers['Accept']).toBe('application/json');
    });

    it('attaches Bearer token provided via setAuthTokenGetter when argument is undefined', () => {
      setAuthTokenGetter(() => 'contextual-session-token');
      const headers = buildHeaders(undefined);
      expect(headers['Authorization']).toBe('Bearer contextual-session-token');
    });

    it('omits Authorization header when token is null or empty', () => {
      const headers1 = buildHeaders(null);
      expect(headers1['Authorization']).toBeUndefined();

      const headers2 = buildHeaders('   ');
      expect(headers2['Authorization']).toBeUndefined();
    });

    it('prefers explicit token argument over setAuthTokenGetter', () => {
      setAuthTokenGetter(() => 'getter-token');
      const headers = buildHeaders('explicit-token');
      expect(headers['Authorization']).toBe('Bearer explicit-token');
    });
  });

  describe('2. Client-Side Input Validation (Pre-flight Rejection)', () => {
    const validFutureStart = new Date(Date.now() + 86400000).toISOString();
    const validFutureEnd = new Date(Date.now() + 86400000 + 28800000).toISOString(); // +8h

    it('rejects createShift with missing required assigneeUserId without dispatching network request', async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: '',
          startsAt: validFutureStart,
          endsAt: validFutureEnd,
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(result.error?.message).toContain('Assignee is required');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects createShift when endsAt is before startsAt', async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: validFutureEnd,
          endsAt: validFutureStart, // Inverted!
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(result.error?.message).toContain('End time must be strictly after start time');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects createShift when shift length exceeds 24 hours (FR-043)', async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const start = new Date(Date.now() + 86400000).toISOString();
      const endExceeding = new Date(Date.now() + 86400000 + 25 * 3600000).toISOString(); // 25 hours

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: start,
          endsAt: endExceeding,
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(result.error?.message).toContain('Shift duration cannot exceed 24 hours');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects createShift when title exceeds 60 characters', async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: validFutureStart,
          endsAt: validFutureEnd,
          title: 'A'.repeat(61),
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(result.error?.message).toContain('Title cannot exceed 60 characters');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('rejects updateShift with missing or non-positive version (FR-045)', async () => {
      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const result = await updateShift(
        mockTeamId,
        mockShiftId,
        { version: 0 } as any,
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('VALIDATION_ERROR');
      expect(result.error?.message).toContain('Version must be a positive integer');
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('3. createShift (POST /v1/teams/:teamId/shifts)', () => {
    const validFutureStart = new Date(Date.now() + 86400000).toISOString();
    const validFutureEnd = new Date(Date.now() + 86400000 + 28800000).toISOString();

    const mockShiftResponse: Shift = {
      id: 'shift-101',
      teamId: mockTeamId,
      assigneeUserId: 'user-01',
      assigneeName: 'Chef Alice',
      role: 'STAFF',
      startsAt: validFutureStart,
      endsAt: validFutureEnd,
      title: 'Morning Grill',
      notes: 'Station setup',
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    it('successfully creates shift (HTTP 201 Created)', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => mockShiftResponse,
      });

      const input: CreateShiftInput = {
        assigneeUserId: 'user-01',
        startsAt: validFutureStart,
        endsAt: validFutureEnd,
        title: 'Morning Grill',
        notes: 'Station setup',
      };

      const result = await createShift(mockTeamId, input, mockToken);

      expect(result.success).toBe(true);
      expect(result.data?.id).toBe('shift-101');
      expect(result.data?.assigneeName).toBe('Chef Alice');
      expect(result.data?.version).toBe(1);

      // Verify fetch arguments
      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`/v1/teams/${mockTeamId}/shifts`);
      expect(init.method).toBe('POST');
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
      expect(init.headers['Content-Type']).toBe('application/json');
      expect(JSON.parse(init.body)).toEqual(input);
    });

    it('handles 409 SHIFT_OVERLAP conflict with conflictingShiftId', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          error: 'SHIFT_OVERLAP',
          message: 'Shift time overlaps with an existing active shift for this team member',
          conflictingShiftId: 'shift-existing-999',
        }),
      });

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: validFutureStart,
          endsAt: validFutureEnd,
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('SHIFT_OVERLAP');
      expect(result.error?.message).toContain('overlaps with an existing active shift');
      expect(result.error?.conflictingShiftId).toBe('shift-existing-999');
      expect(result.error?.isUnavailable).toBe(false);
    });

    it('handles 422 ASSIGNEE_NOT_MEMBER error', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({
          error: 'ASSIGNEE_NOT_MEMBER',
          message: 'Assignee is not an active member of this team',
        }),
      });

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-stranger',
          startsAt: validFutureStart,
          endsAt: validFutureEnd,
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('ASSIGNEE_NOT_MEMBER');
      expect(result.error?.message).toContain('not an active member');
    });

    it('handles 422 SHIFT_IN_PAST error from server', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({
          error: 'SHIFT_IN_PAST',
          message: 'A new shift cannot start in the past',
        }),
      });

      // skipClientValidation to exercise server response parsing
      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: '2026-01-01T09:00:00Z',
          endsAt: '2026-01-01T17:00:00Z',
        },
        mockToken,
        { skipClientValidation: true }
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('SHIFT_IN_PAST');
      expect(result.error?.message).toContain('cannot start in the past');
    });

    it('handles 402 TEAM_RESTRICTED due to past-due subscription', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 402,
        json: async () => ({
          error: 'TEAM_RESTRICTED',
          message: 'Team write access is restricted due to past-due subscription',
        }),
      });

      const result = await createShift(
        mockTeamId,
        {
          assigneeUserId: 'user-01',
          startsAt: validFutureStart,
          endsAt: validFutureEnd,
        },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TEAM_RESTRICTED');
      expect(result.error?.message).toContain('restricted');
    });
  });

  describe('4. updateShift (PATCH /v1/teams/:teamId/shifts/:shiftId)', () => {
    const mockUpdatedResponse: Shift = {
      id: mockShiftId,
      teamId: mockTeamId,
      assigneeUserId: 'user-02',
      assigneeName: 'Chef Bob',
      role: 'STAFF',
      startsAt: '2026-10-31T10:00:00Z',
      endsAt: '2026-10-31T18:00:00Z',
      title: 'Updated Shift',
      notes: undefined,
      version: 2,
    };

    it('successfully updates shift with bumped version (HTTP 200 OK)', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockUpdatedResponse,
      });

      const input: UpdateShiftInput = {
        version: 1,
        assigneeUserId: 'user-02',
        title: 'Updated Shift',
      };

      const result = await updateShift(mockTeamId, mockShiftId, input, mockToken);

      expect(result.success).toBe(true);
      expect(result.data?.version).toBe(2);
      expect(result.data?.title).toBe('Updated Shift');

      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`/v1/teams/${mockTeamId}/shifts/${mockShiftId}`);
      expect(init.method).toBe('PATCH');
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
      expect(JSON.parse(init.body)).toEqual(input);
    });

    it('handles 409 STALE_VERSION optimistic locking conflict (FR-045)', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          error: 'STALE_VERSION',
          message: 'Shift was modified by another user. Please refresh and try again.',
        }),
      });

      const result = await updateShift(
        mockTeamId,
        mockShiftId,
        { version: 1, title: 'Conflicting Edit' },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('STALE_VERSION');
      expect(result.error?.message).toContain('modified by another user');
    });

    it('handles 404 SHIFT_NOT_FOUND', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({
          error: 'SHIFT_NOT_FOUND',
          message: 'Shift not found or already deleted',
        }),
      });

      const result = await updateShift(
        mockTeamId,
        'non-existent-shift',
        { version: 1 },
        mockToken
      );

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('SHIFT_NOT_FOUND');
    });
  });

  describe('5. deleteShift (DELETE /v1/teams/:teamId/shifts/:shiftId)', () => {
    it('successfully soft deletes shift (HTTP 204 No Content)', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        text: async () => '',
      });

      const result = await deleteShift(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(true);
      expect(result.data?.success).toBe(true);

      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`/v1/teams/${mockTeamId}/shifts/${mockShiftId}`);
      expect(init.method).toBe('DELETE');
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
    });

    it('handles 404 SHIFT_NOT_FOUND on repeated deletion (FR-046)', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({
          error: 'SHIFT_NOT_FOUND',
          message: 'Shift not found or already deleted',
        }),
      });

      const result = await deleteShift(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('SHIFT_NOT_FOUND');
    });

    it('handles 402 TEAM_RESTRICTED for delete operations', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 402,
        json: async () => ({
          error: 'TEAM_RESTRICTED',
          message: 'Team write access is restricted due to past-due subscription',
        }),
      });

      const result = await deleteShift(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TEAM_RESTRICTED');
    });
  });

  describe('6. fetchShiftDetail (GET /v1/teams/:teamId/shifts/:shiftId)', () => {
    it('successfully retrieves shift details (HTTP 200 OK)', async () => {
      const mockDetail: Shift = {
        id: mockShiftId,
        teamId: mockTeamId,
        assigneeUserId: 'user-01',
        assigneeName: 'Chef Alice',
        role: 'STAFF',
        startsAt: '2026-10-30T09:00:00Z',
        endsAt: '2026-10-30T17:00:00Z',
        title: 'Lunch Shift',
        version: 1,
      };

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockDetail,
      });

      const result = await fetchShiftDetail(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(true);
      expect(result.data?.id).toBe(mockShiftId);
      expect(result.data?.title).toBe('Lunch Shift');

      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`/v1/teams/${mockTeamId}/shifts/${mockShiftId}`);
      expect(init.method).toBe('GET');
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
    });
  });

  describe('7. fetchTeamShifts & fetchUpcomingShifts', () => {
    it('fetches team calendar shifts with query params and Bearer header', async () => {
      const from = new Date(2026, 9, 26);
      const to = new Date(2026, 10, 1);

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          shifts: [
            {
              id: 'shift-1',
              teamId: mockTeamId,
              assigneeUserId: 'user-01',
              assigneeName: 'Alice',
              role: 'STAFF',
              startsAt: from.toISOString(),
              endsAt: to.toISOString(),
              version: 1,
            },
          ],
          serverTime: new Date().toISOString(),
        }),
      });

      const result = await fetchTeamShifts(mockTeamId, from, to, 'user-01', mockToken);

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);

      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`from=${encodeURIComponent(from.toISOString())}`);
      expect(url).toContain(`assigneeId=user-01`);
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
    });

    it('rejects window exceeding 42 days with WINDOW_TOO_LARGE before network dispatch', async () => {
      const from = new Date(2026, 9, 1);
      const to = new Date(from.getTime() + 45 * 86400000); // 45 days

      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const result = await fetchTeamShifts(mockTeamId, from, to);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('WINDOW_TOO_LARGE');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('fetches upcoming personal shifts with Bearer authorization', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          shifts: [],
          serverTime: new Date().toISOString(),
        }),
      });

      const result = await fetchUpcomingShifts(mockTeamId, mockToken);

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);

      const [url, init] = (global.fetch as any).mock.calls[0];
      expect(url).toContain(`/v1/teams/${mockTeamId}/me/shifts/upcoming`);
      expect(init.headers['Authorization']).toBe(`Bearer ${mockToken}`);
    });
  });

  describe('8. Backend Unavailability & Network Failure Invariants', () => {
    it('handles network disconnection without throwing', async () => {
      global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      const result = await fetchShiftDetail(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('NETWORK_ERROR');
      expect(result.error?.isUnavailable).toBe(true);
      expect(result.error?.message).toContain('Unable to connect to Rota backend');
    });

    it('handles 503 DATABASE_UNAVAILABLE as unavailable server failure', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({
          error: 'DATABASE_UNAVAILABLE',
          message: 'Shard database for this team is unavailable',
        }),
      });

      const result = await fetchShiftDetail(mockTeamId, mockShiftId, mockToken);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('DATABASE_UNAVAILABLE');
      expect(result.error?.isUnavailable).toBe(true);
    });

    it('NEVER reports false success on any HTTP error status (400, 401, 402, 403, 404, 409, 422, 500, 503)', async () => {
      const errorStatuses = [400, 401, 402, 403, 404, 409, 422, 500, 503];

      for (const status of errorStatuses) {
        global.fetch = vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => ({
            error: `ERROR_${status}`,
            message: `Failure with status ${status}`,
          }),
        });

        const res = await deleteShift(mockTeamId, mockShiftId, mockToken);
        expect(res.success).toBe(false);
        expect(res.data).toBeUndefined();
        expect(res.error).toBeDefined();
      }
    });
  });
});
