/**
 * Rota Mobile — Shift Swaps & Approvals API Client (Stages S2 & S3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-082, Section 4.2, Section 10.1
 * Connected Backend Contracts: Stage S1 Swap Endpoints (/v1/teams/:teamId/swaps*)
 */

import type * as CryptoModule from 'expo-crypto';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { ApiClientResult, StructuredApiError, apiRequest } from './apiClient';
import type { TeamMemberSummary } from './onboardingApi';
import type { SwapCardStatus } from '../components/ui/SwapRequestCard';
import type { Shift } from '../types/schedule';
import { queryKeys } from '../state/queryClient';
import { isManagerOrOwnerRole, tryNormalizeRole, type UserRole } from '../utils/roles';

export type SwapStatus =
  | 'PENDING_COLLEAGUE'
  | 'PENDING_MANAGER'
  | 'APPROVED'
  | 'REJECTED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'EXPIRED';

export type SwapScope = 'mine' | 'review';
export type SwapRespondDecision = 'ACCEPT' | 'DECLINE';
export type SwapManagerDecision = 'APPROVE' | 'REJECT';
export type SwapUiFilter =
  | 'ALL'
  | 'OPEN'
  | 'PENDING_COLLEAGUE'
  | 'PENDING_MANAGER'
  | 'RESOLVED';

export interface SwapRequest {
  id: string;
  teamId: string;
  shiftId: string;
  requesterUserId: string;
  requesterName: string;
  requesterRole: UserRole | null;
  targetUserId: string;
  targetName: string;
  targetRole: UserRole | null;
  status: SwapStatus;
  requesterNote: string | null;
  decisionReason: string | null;
  cancelReason: string | null;
  decidedByUserId: string | null;
  decidedByName: string | null;
  targetRespondedAt: string | null;
  decidedAt: string | null;
  shiftStartsAt: string;
  shiftEndsAt: string;
  shiftTitle: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSwapInput {
  shiftId: string;
  targetUserId: string;
  note?: string | null;
}

export interface DecideSwapInput {
  decision: SwapManagerDecision;
  reason?: string | null;
}

export interface SwapCacheSnapshot {
  entries: Array<[QueryKey, unknown]>;
}

const ACTIVE_SWAP_STATUSES: ReadonlySet<SwapStatus> = new Set([
  'PENDING_COLLEAGUE',
  'PENDING_MANAGER',
]);

const VALID_SWAP_STATUSES: ReadonlySet<SwapStatus> = new Set([
  'PENDING_COLLEAGUE',
  'PENDING_MANAGER',
  'APPROVED',
  'REJECTED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
]);

function getExpoCrypto(): typeof CryptoModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-crypto') as typeof CryptoModule;
  } catch {
    return null;
  }
}

/**
 * Generates an RFC 4122 UUID token suitable for `Idempotency-Key` headers (PRD Section 10.1).
 * Works across Expo Hermes (`expo-crypto`), Web (`globalThis.crypto`), and Vitest/Node.
 */
export function generateSwapIdempotencyKey(): string {
  const expoCrypto = getExpoCrypto();
  if (expoCrypto && typeof expoCrypto.randomUUID === 'function') {
    try {
      return expoCrypto.randomUUID();
    } catch {
      // fall through
    }
  }
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }

  // Fallback RFC 4122 v4 token without spaces, well within the 128-char server rule
  const segment = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  const raw = `${segment()}-${segment().slice(0, 4)}-4${segment().slice(1, 4)}-a${segment().slice(1, 4)}-${segment()}${segment().slice(0, 4)}`;
  return raw.slice(0, 36);
}

export function normalizeSwapStatus(raw: unknown): SwapStatus {
  const upper = String(raw ?? 'PENDING_COLLEAGUE').toUpperCase() as SwapStatus;
  return VALID_SWAP_STATUSES.has(upper) ? upper : 'PENDING_COLLEAGUE';
}

export function toSwapCardStatus(status: SwapStatus): SwapCardStatus {
  switch (status) {
    case 'PENDING_COLLEAGUE':
      return 'pending_colleague';
    case 'PENDING_MANAGER':
      return 'pending_manager';
    case 'APPROVED':
      return 'approved';
    case 'REJECTED':
      return 'rejected';
    case 'DECLINED':
      return 'declined';
    case 'EXPIRED':
      return 'expired';
    case 'CANCELLED':
    default:
      return 'cancelled';
  }
}

export function isSwapActiveStatus(status: SwapStatus): boolean {
  return ACTIVE_SWAP_STATUSES.has(status);
}

export function isSwapTerminalStatus(status: SwapStatus): boolean {
  return !ACTIVE_SWAP_STATUSES.has(status);
}

export function normalizeSwapRequest(raw: unknown, fallbackTeamId = ''): SwapRequest {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const requesterRole =
    typeof obj.requesterRole === 'string' ? tryNormalizeRole(obj.requesterRole) : null;
  const targetRole =
    typeof obj.targetRole === 'string' ? tryNormalizeRole(obj.targetRole) : null;
  const rawVersion = Number(obj.version);

  return {
    id: String(obj.id ?? ''),
    teamId: String(obj.teamId ?? fallbackTeamId),
    shiftId: String(obj.shiftId ?? ''),
    requesterUserId: String(obj.requesterUserId ?? ''),
    requesterName:
      typeof obj.requesterName === 'string' && obj.requesterName.trim().length > 0
        ? obj.requesterName.trim()
        : 'Member',
    requesterRole,
    targetUserId: String(obj.targetUserId ?? ''),
    targetName:
      typeof obj.targetName === 'string' && obj.targetName.trim().length > 0
        ? obj.targetName.trim()
        : 'Member',
    targetRole,
    status: normalizeSwapStatus(obj.status),
    requesterNote: typeof obj.requesterNote === 'string' ? obj.requesterNote : null,
    decisionReason: typeof obj.decisionReason === 'string' ? obj.decisionReason : null,
    cancelReason: typeof obj.cancelReason === 'string' ? obj.cancelReason : null,
    decidedByUserId: typeof obj.decidedByUserId === 'string' ? obj.decidedByUserId : null,
    decidedByName: typeof obj.decidedByName === 'string' ? obj.decidedByName : null,
    targetRespondedAt:
      typeof obj.targetRespondedAt === 'string' ? obj.targetRespondedAt : null,
    decidedAt: typeof obj.decidedAt === 'string' ? obj.decidedAt : null,
    shiftStartsAt: String(obj.shiftStartsAt ?? ''),
    shiftEndsAt: String(obj.shiftEndsAt ?? ''),
    shiftTitle: typeof obj.shiftTitle === 'string' ? obj.shiftTitle : null,
    version: Number.isFinite(rawVersion) && rawVersion >= 1 ? Math.trunc(rawVersion) : 1,
    createdAt: String(obj.createdAt ?? ''),
    updatedAt: String(obj.updatedAt ?? ''),
  };
}

/**
 * Checks whether the current signed-in user (Owner, Manager, or Staff) may initiate
 * a swap request for a given shift (PRD Section 4.2 & FR-069).
 */
export function canUserInitiateSwapForShift(
  shift: Pick<Shift, 'assigneeUserId' | 'startsAt' | 'activeSwapStatus' | 'isFixture'>,
  currentUserId?: string | null,
  options?: { nowMs?: number; memberCount?: number }
): { allowed: boolean; reason?: string } {
  if (!currentUserId || shift.assigneeUserId !== currentUserId) {
    return {
      allowed: false,
      reason: 'Only the member assigned to this shift can request a swap.',
    };
  }
  if (shift.isFixture) {
    return {
      allowed: false,
      reason: 'Preview fixture shifts cannot be swapped.',
    };
  }
  if (shift.activeSwapStatus) {
    return {
      allowed: false,
      reason: 'An active swap request already exists for this shift.',
    };
  }
  if (typeof options?.memberCount === 'number' && options.memberCount <= 1) {
    return {
      allowed: false,
      reason: 'Invite at least one colleague to your workspace before requesting a shift swap.',
    };
  }
  const startMs = Date.parse(shift.startsAt);
  const nowMs = options?.nowMs ?? Date.now();
  if (!Number.isFinite(startMs) || startMs <= nowMs) {
    return {
      allowed: false,
      reason: 'Swap requests are only available for shifts that have not started yet.',
    };
  }
  return { allowed: true };
}

export function canUserRespondToSwap(
  swap: Pick<SwapRequest, 'status' | 'targetUserId' | 'shiftStartsAt'>,
  currentUserId?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!currentUserId) return false;
  if (swap.status !== 'PENDING_COLLEAGUE') return false;
  if (swap.targetUserId !== currentUserId) return false;
  const startMs = Date.parse(swap.shiftStartsAt);
  if (Number.isFinite(startMs) && startMs <= nowMs) return false;
  return true;
}

export function canUserCancelSwap(
  swap: Pick<SwapRequest, 'status' | 'requesterUserId' | 'shiftStartsAt'>,
  currentUserId?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!currentUserId) return false;
  if (!isSwapActiveStatus(swap.status)) return false;
  if (swap.requesterUserId !== currentUserId) return false;
  const startMs = Date.parse(swap.shiftStartsAt);
  if (Number.isFinite(startMs) && startMs <= nowMs) return false;
  return true;
}

export function canUserDecideSwap(
  swap: Pick<SwapRequest, 'status' | 'requesterUserId' | 'targetUserId' | 'shiftStartsAt'>,
  currentUserId?: string | null,
  currentUserRole?: UserRole | string | null,
  nowMs: number = Date.now()
): boolean {
  if (!currentUserId || !isManagerOrOwnerRole(currentUserRole)) return false;
  if (swap.status !== 'PENDING_MANAGER') return false;
  if (swap.requesterUserId === currentUserId || swap.targetUserId === currentUserId) {
    return false;
  }
  const startMs = Date.parse(swap.shiftStartsAt);
  if (Number.isFinite(startMs) && startMs <= nowMs) return false;
  return true;
}

export function filterEligibleSwapColleagues(
  members: TeamMemberSummary[],
  requesterUserId?: string | null
): TeamMemberSummary[] {
  if (!requesterUserId) return members;
  return members.filter((member) => member.userId !== requesterUserId);
}

/**
 * Checks client-side roster visibility for whether at least one uninvolved Owner/Manager
 * exists to approve the swap (matches Stage S1 NO_ELIGIBLE_APPROVER check).
 */
export function hasNoEligibleApproverRisk(
  members: TeamMemberSummary[],
  requesterUserId?: string | null,
  targetUserId?: string | null
): boolean {
  if (!requesterUserId || !targetUserId || members.length === 0) {
    return false;
  }
  const eligibleApprovers = members.filter(
    (m) =>
      isManagerOrOwnerRole(m.role) &&
      m.userId !== requesterUserId &&
      m.userId !== targetUserId
  );
  return eligibleApprovers.length === 0;
}

export function filterSwapsByUiFilter(
  swaps: SwapRequest[],
  filter: SwapUiFilter
): SwapRequest[] {
  switch (filter) {
    case 'OPEN':
      return swaps.filter((s) => isSwapActiveStatus(s.status));
    case 'PENDING_COLLEAGUE':
      return swaps.filter((s) => s.status === 'PENDING_COLLEAGUE');
    case 'PENDING_MANAGER':
      return swaps.filter((s) => s.status === 'PENDING_MANAGER');
    case 'RESOLVED':
      return swaps.filter((s) => isSwapTerminalStatus(s.status));
    case 'ALL':
    default:
      return swaps;
  }
}

export function formatSwapApiErrorMessage(error?: unknown): string {
  if (!error) {
    return 'An unexpected error occurred while processing the swap request.';
  }

  if (error instanceof Error && !('code' in error)) {
    return error.message || 'An unexpected error occurred while processing the swap request.';
  }

  const errObj = error as Partial<StructuredApiError>;
  const code = errObj.code;
  const message = errObj.message;

  switch (code) {
    case 'SHIFT_OVERLAP':
      return (
        message ||
        'Target colleague already has an overlapping shift during this time.'
      );
    case 'SWAP_ALREADY_PENDING':
      return message || 'An active swap request already exists for this shift.';
    case 'NO_ELIGIBLE_APPROVER':
      return (
        message ||
        'No uninvolved Owner or Manager is available to approve this swap request.'
      );
    case 'IDEMPOTENCY_IN_PROGRESS':
      return (
        message ||
        'Your previous swap submission is still in progress. Please wait a moment before retrying.'
      );
    case 'IDEMPOTENCY_KEY_REUSED':
      return (
        message ||
        'This swap form was modified. Please submit again as a fresh request.'
      );
    case 'INVALID_STATE':
      return (
        message ||
        'This swap request has already changed state or its shift has started. Refresh to view the latest status.'
      );
    case 'NOT_YOUR_SHIFT':
      return message || 'You can only request a swap for a shift assigned to you.';
    case 'INVALID_TARGET':
      return message || 'Please select another active colleague in this workspace.';
    case 'SHIFT_IN_PAST':
      return message || 'Cannot request a swap for a shift that has already started.';
    case 'TEAM_RESTRICTED':
      return (
        message ||
        'Swap actions are restricted because the workspace subscription needs billing attention.'
      );
    case 'FORBIDDEN':
      return message || 'You do not have permission to perform this swap action.';
    case 'NOT_FOUND':
      return message || 'This swap request or shift could not be found.';
    case 'TOO_MANY_REQUESTS':
    case 'RATE_LIMITED':
      if (typeof errObj.retryAfterSeconds === 'number' && errObj.retryAfterSeconds > 0) {
        return `Too many requests. Try again in ${errObj.retryAfterSeconds} seconds.`;
      }
      return message || 'Too many requests. Please wait a moment and try again.';
    case 'NETWORK_ERROR':
      return (
        message ||
        'Connection lost. You can safely retry with the same request once back online.'
      );
    default:
      return message || 'Unable to complete swap action.';
  }
}

/**
 * 1. GET /v1/teams/:teamId/swaps
 */
export async function listSwaps(
  teamId: string,
  options?: { scope?: SwapScope; status?: SwapStatus }
): Promise<ApiClientResult<SwapRequest[]>> {
  const params = new URLSearchParams();
  if (options?.scope) {
    params.set('scope', options.scope);
  }
  if (options?.status) {
    params.set('status', options.status);
  }
  const qs = params.toString();
  const path = `/v1/teams/${encodeURIComponent(teamId)}/swaps${qs ? `?${qs}` : ''}`;

  const res = await apiRequest<{ swaps?: unknown[] }>(path, {
    method: 'GET',
    auth: true,
  });

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SWAPS_LOAD_FAILED',
        message: 'Unable to load shift swaps.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  const rawSwaps = Array.isArray(res.data.swaps) ? res.data.swaps : [];
  return {
    success: true,
    status: res.status,
    data: rawSwaps.map((item) => normalizeSwapRequest(item, teamId)),
  };
}

/**
 * 2. GET /v1/teams/:teamId/swaps/:swapId
 */
export async function fetchSwapDetail(
  teamId: string,
  swapId: string
): Promise<ApiClientResult<SwapRequest>> {
  const res = await apiRequest<{ swap?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/swaps/${encodeURIComponent(swapId)}`,
    {
      method: 'GET',
      auth: true,
    }
  );

  if (!res.success || !res.data?.swap) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'NOT_FOUND',
        message: 'Swap request not found.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeSwapRequest(res.data.swap, teamId),
  };
}

/**
 * 3. POST /v1/teams/:teamId/swaps
 * Enforces `Idempotency-Key` header for safe double-tap & network retry deduplication.
 */
export async function createSwapRequest(
  teamId: string,
  input: CreateSwapInput,
  options?: { idempotencyKey?: string }
): Promise<ApiClientResult<SwapRequest>> {
  const trimmedNote =
    typeof input.note === 'string' && input.note.trim().length > 0
      ? input.note.trim()
      : null;

  if (trimmedNote && trimmedNote.length > 500) {
    return {
      success: false,
      status: 400,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Swap note cannot exceed 500 characters.',
        status: 400,
        fieldErrors: { note: 'Swap note cannot exceed 500 characters.' },
        isUnavailable: false,
      },
    };
  }

  const rawKey = options?.idempotencyKey?.trim();
  const idempotencyKey =
    rawKey && rawKey.length > 0 && !/\s/.test(rawKey) && rawKey.length <= 128
      ? rawKey
      : generateSwapIdempotencyKey();

  const res = await apiRequest<{ swap?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/swaps`,
    {
      method: 'POST',
      auth: true,
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: {
        shiftId: input.shiftId,
        targetUserId: input.targetUserId,
        ...(trimmedNote !== null ? { note: trimmedNote } : {}),
      },
    }
  );

  if (!res.success || !res.data?.swap) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SWAP_CREATE_FAILED',
        message: 'Unable to submit swap request.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeSwapRequest(res.data.swap, teamId),
  };
}

/**
 * 4. POST /v1/teams/:teamId/swaps/:swapId/respond
 */
export async function respondToSwap(
  teamId: string,
  swapId: string,
  decision: SwapRespondDecision
): Promise<ApiClientResult<SwapRequest>> {
  const res = await apiRequest<{ swap?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/swaps/${encodeURIComponent(swapId)}/respond`,
    {
      method: 'POST',
      auth: true,
      body: { decision },
    }
  );

  if (!res.success || !res.data?.swap) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SWAP_RESPOND_FAILED',
        message: 'Unable to submit colleague response.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeSwapRequest(res.data.swap, teamId),
  };
}

/**
 * 5. POST /v1/teams/:teamId/swaps/:swapId/cancel
 */
export async function cancelSwap(
  teamId: string,
  swapId: string
): Promise<ApiClientResult<SwapRequest>> {
  const res = await apiRequest<{ swap?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/swaps/${encodeURIComponent(swapId)}/cancel`,
    {
      method: 'POST',
      auth: true,
      body: {},
    }
  );

  if (!res.success || !res.data?.swap) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SWAP_CANCEL_FAILED',
        message: 'Unable to cancel swap request.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeSwapRequest(res.data.swap, teamId),
  };
}

/**
 * 6. POST /v1/teams/:teamId/swaps/:swapId/decision
 */
export async function decideSwap(
  teamId: string,
  swapId: string,
  input: DecideSwapInput
): Promise<ApiClientResult<SwapRequest>> {
  const trimmedReason =
    typeof input.reason === 'string' && input.reason.trim().length > 0
      ? input.reason.trim()
      : null;

  if (trimmedReason && trimmedReason.length > 500) {
    return {
      success: false,
      status: 400,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Decision reason cannot exceed 500 characters.',
        status: 400,
        fieldErrors: { reason: 'Decision reason cannot exceed 500 characters.' },
        isUnavailable: false,
      },
    };
  }

  const res = await apiRequest<{ swap?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/swaps/${encodeURIComponent(swapId)}/decision`,
    {
      method: 'POST',
      auth: true,
      body: {
        decision: input.decision,
        ...(trimmedReason !== null ? { reason: trimmedReason } : {}),
      },
    }
  );

  if (!res.success || !res.data?.swap) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SWAP_DECISION_FAILED',
        message: 'Unable to record manager decision.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeSwapRequest(res.data.swap, teamId),
  };
}

type CachedShiftCollection = Shift[] | { shifts: Shift[]; serverTime?: string };

function updateCachedShiftArrayActiveStatus<T extends CachedShiftCollection | undefined>(
  collection: T,
  shiftId: string,
  nextStatus: string | null,
  newAssignee?: { userId: string; name: string; role?: Shift['role'] }
): T {
  const list = Array.isArray(collection)
    ? collection
    : collection && typeof collection === 'object' && Array.isArray(collection.shifts)
    ? collection.shifts
    : null;
  if (!list) return collection;

  let changed = false;
  const next = list.map((shift) => {
    if (shift.id !== shiftId) return shift;
    changed = true;
    return {
      ...shift,
      activeSwapStatus: nextStatus,
      ...(newAssignee
        ? {
            assigneeUserId: newAssignee.userId,
            assigneeName: newAssignee.name,
            ...(newAssignee.role ? { role: newAssignee.role } : {}),
          }
        : {}),
    };
  });
  if (!changed) return collection;
  if (Array.isArray(collection)) {
    return next as T;
  }
  return { ...(collection as { shifts: Shift[]; serverTime?: string }), shifts: next } as T;
}

/**
 * Applies optimistic cache state when creating a swap request and captures a rollback snapshot.
 */
export function applyOptimisticSwapCreateToCache(
  queryClient: QueryClient,
  teamId: string,
  optimisticSwap: SwapRequest
): SwapCacheSnapshot {
  const snapshotMap = new Map<string, [QueryKey, unknown]>();
  const recordEntry = (key: QueryKey, data: unknown) => {
    const serialized = JSON.stringify(key);
    if (!snapshotMap.has(serialized)) {
      snapshotMap.set(serialized, [key, data]);
    }
  };

  for (const [key, data] of queryClient.getQueriesData({ queryKey: queryKeys.swapsAll(teamId) })) {
    recordEntry(key, data);
  }
  for (const [key, data] of queryClient.getQueriesData({ queryKey: ['shifts', teamId] })) {
    recordEntry(key, data);
  }
  for (const [key, data] of queryClient.getQueriesData({ queryKey: ['upcomingShifts', teamId] })) {
    recordEntry(key, data);
  }
  const shiftDetailKey = queryKeys.shiftDetail(teamId, optimisticSwap.shiftId);
  recordEntry(shiftDetailKey, queryClient.getQueryData(shiftDetailKey));

  const mineKey = queryKeys.swaps(teamId, 'mine');
  recordEntry(mineKey, queryClient.getQueryData(mineKey));

  // Populate swap-detail cache for optimistic swap ID
  const detailKey = queryKeys.swapDetail(teamId, optimisticSwap.id);
  recordEntry(detailKey, queryClient.getQueryData(detailKey));
  queryClient.setQueryData<SwapRequest>(detailKey, optimisticSwap);

  // Optimistically prepend into `mine` swap cache (and any `PENDING_COLLEAGUE` filtered cache)
  const existingMine = queryClient.getQueryData<SwapRequest[]>(mineKey);
  queryClient.setQueryData<SwapRequest[]>(mineKey, (prev) => {
    const list = Array.isArray(prev) ? prev : [];
    const deduped = list.filter((s) => s.id !== optimisticSwap.id);
    return [optimisticSwap, ...deduped];
  });
  if (!existingMine) {
    // Ensure snapshot records undefined so rollback removes synthetic query data
    snapshotMap.set(JSON.stringify(mineKey), [mineKey, undefined]);
  }

  // Optimistically tag cached shift with activeSwapStatus = 'PENDING_COLLEAGUE'
  queryClient.setQueriesData<Shift[]>(
    { queryKey: ['shifts', teamId] },
    (prev) => updateCachedShiftArrayActiveStatus(prev, optimisticSwap.shiftId, 'PENDING_COLLEAGUE')
  );
  queryClient.setQueriesData<Shift[]>(
    { queryKey: ['upcomingShifts', teamId] },
    (prev) => updateCachedShiftArrayActiveStatus(prev, optimisticSwap.shiftId, 'PENDING_COLLEAGUE')
  );
  queryClient.setQueryData<Shift | undefined>(shiftDetailKey, (prev) =>
    prev ? { ...prev, activeSwapStatus: 'PENDING_COLLEAGUE' } : prev
  );

  return {
    entries: Array.from(snapshotMap.values()),
  };
}

/**
 * Reconciles temporary optimistic swap ID with the real server-returned SwapRequest.
 * Removes temporary optimistic cache entries and ensures queries reflect the authoritative record.
 */
export function reconcileOptimisticSwapInCache(
  queryClient: QueryClient,
  teamId: string,
  optimisticId: string,
  realSwap: SwapRequest
): void {
  if (optimisticId !== realSwap.id) {
    queryClient.removeQueries({
      queryKey: queryKeys.swapDetail(teamId, optimisticId),
      exact: true,
    });
    queryClient.setQueriesData<SwapRequest[]>(
      { queryKey: queryKeys.swapsAll(teamId) },
      (prev) => {
        if (!Array.isArray(prev)) return prev;
        const filtered = prev.filter((s) => s.id !== optimisticId && s.id !== realSwap.id);
        return [realSwap, ...filtered];
      }
    );
  }
  queryClient.setQueryData<SwapRequest>(
    queryKeys.swapDetail(teamId, realSwap.id),
    realSwap
  );
}

/**
 * Applies optimistic status transitions for respond, cancel, or manager decision actions
 * and captures a full snapshot for exact rollback on server/network rejection.
 */
export function applyOptimisticSwapMutationToCache(
  queryClient: QueryClient,
  swap: SwapRequest,
  nextStatus: SwapStatus,
  overrides?: Partial<SwapRequest>
): SwapCacheSnapshot {
  const teamId = swap.teamId;
  const snapshotMap = new Map<string, [QueryKey, unknown]>();
  const recordEntry = (key: QueryKey, data: unknown) => {
    const serialized = JSON.stringify(key);
    if (!snapshotMap.has(serialized)) {
      snapshotMap.set(serialized, [key, data]);
    }
  };

  for (const [key, data] of queryClient.getQueriesData({ queryKey: queryKeys.swapsAll(teamId) })) {
    recordEntry(key, data);
  }
  const detailKey = queryKeys.swapDetail(teamId, swap.id);
  recordEntry(detailKey, queryClient.getQueryData(detailKey));
  for (const [key, data] of queryClient.getQueriesData({ queryKey: ['shifts', teamId] })) {
    recordEntry(key, data);
  }
  for (const [key, data] of queryClient.getQueriesData({ queryKey: ['upcomingShifts', teamId] })) {
    recordEntry(key, data);
  }
  const shiftDetailKey = queryKeys.shiftDetail(teamId, swap.shiftId);
  recordEntry(shiftDetailKey, queryClient.getQueryData(shiftDetailKey));

  const updatedSwap: SwapRequest = {
    ...swap,
    status: nextStatus,
    version: swap.version + 1,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };

  queryClient.setQueryData<SwapRequest>(detailKey, updatedSwap);
  queryClient.setQueriesData<SwapRequest[]>(
    { queryKey: queryKeys.swapsAll(teamId) },
    (prev) => {
      if (!Array.isArray(prev)) return prev;
      return prev.map((item) => (item.id === swap.id ? updatedSwap : item));
    }
  );

  const nextShiftSwapStatus = isSwapActiveStatus(nextStatus) ? nextStatus : null;
  const nextAssignee =
    nextStatus === 'APPROVED'
      ? {
          userId: swap.targetUserId,
          name: swap.targetName,
        }
      : undefined;

  queryClient.setQueriesData<Shift[]>(
    { queryKey: ['shifts', teamId] },
    (prev) =>
      updateCachedShiftArrayActiveStatus(prev, swap.shiftId, nextShiftSwapStatus, nextAssignee)
  );
  queryClient.setQueriesData<Shift[]>(
    { queryKey: ['upcomingShifts', teamId] },
    (prev) =>
      updateCachedShiftArrayActiveStatus(prev, swap.shiftId, nextShiftSwapStatus, nextAssignee)
  );
  queryClient.setQueryData<Shift | undefined>(shiftDetailKey, (prev) =>
    prev
      ? {
          ...prev,
          activeSwapStatus: nextShiftSwapStatus,
          ...(nextAssignee
            ? {
                assigneeUserId: nextAssignee.userId,
                assigneeName: nextAssignee.name,
              }
            : {}),
        }
      : prev
  );

  return {
    entries: Array.from(snapshotMap.values()),
  };
}

export function rollbackSwapCacheSnapshot(
  queryClient: QueryClient,
  snapshot: SwapCacheSnapshot | null | undefined
): void {
  if (!snapshot) return;
  for (const [key, previousData] of snapshot.entries) {
    if (previousData === undefined) {
      queryClient.removeQueries({ queryKey: key, exact: true });
    } else {
      queryClient.setQueryData(key, previousData);
    }
  }
}

export async function invalidateSwapRelatedQueries(
  queryClient: QueryClient,
  teamId: string,
  options?: { swapId?: string; shiftId?: string }
): Promise<void> {
  const tasks: Array<Promise<void>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.swapsAll(teamId), refetchType: 'all' }),
    queryClient.invalidateQueries({ queryKey: ['shifts', teamId], refetchType: 'all' }),
    queryClient.invalidateQueries({ queryKey: ['upcomingShifts', teamId], refetchType: 'all' }),
    queryClient.invalidateQueries({ queryKey: queryKeys.activity(teamId), refetchType: 'all' }),
  ];

  if (options?.swapId) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: queryKeys.swapDetail(teamId, options.swapId),
        refetchType: 'all',
      })
    );
  }
  if (options?.shiftId) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: queryKeys.shiftDetail(teamId, options.shiftId),
        refetchType: 'all',
      })
    );
  }

  await Promise.all(tasks);
}

