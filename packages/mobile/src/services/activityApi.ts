/**
 * Rota Mobile — Activity Feed API Client & Types (Stage ACT-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-054 to FR-068) & Section 10.4
 * Connected Backend Contract: GET /v1/teams/:teamId/activity
 */

import { ApiClientResult, StructuredApiError, apiRequest } from './apiClient';
import { strings } from '../strings/en';

export type ActivityType =
  | 'SHIFT_CREATED'
  | 'SHIFT_UPDATED'
  | 'SHIFT_DELETED'
  | 'SWAP_REQUESTED'
  | 'SWAP_ACCEPTED'
  | 'SWAP_DECLINED'
  | 'SWAP_APPROVED'
  | 'SWAP_REJECTED'
  | 'SWAP_CANCELLED'
  | 'SWAP_EXPIRED';

export interface ActivityActor {
  userId: string;
  name: string;
}

export interface ActivityItem {
  id: string;
  teamId: string;
  type: ActivityType;
  actor: ActivityActor;
  shiftId: string | null;
  swapRequestId: string | null;
  swapId?: string | null;
  summary: Record<string, unknown>;
  createdAt: string; // ISO 8601 string
}

export interface ActivityFeedResponse {
  items: ActivityItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Removes duplicate activity items by id when merging paginated pages.
 * Authority: PRD Section 5.5 Item 47 ("The client removes items with repeated IDs when merging pages").
 */
export function deduplicateActivityItems(items: ActivityItem[]): ActivityItem[] {
  const seenIds = new Set<string>();
  const deduplicated: ActivityItem[] = [];

  for (const item of items) {
    if (!item?.id) continue;
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      deduplicated.push(item);
    }
  }

  return deduplicated;
}

/**
 * Maps raw backend JSON into strongly-typed ActivityItem.
 */
export function normalizeActivityItem(
  raw: unknown,
  teamIdFallback: string
): ActivityItem {
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const actorRaw =
    record.actor && typeof record.actor === 'object' && !Array.isArray(record.actor)
      ? (record.actor as Record<string, unknown>)
      : {};
  const actor: ActivityActor = {
    userId: String(actorRaw.userId || record.actorUserId || ''),
    name: String(actorRaw.name || record.actorName || 'Team Member'),
  };

  const summary =
    record.summary && typeof record.summary === 'object' && !Array.isArray(record.summary)
      ? (record.summary as Record<string, unknown>)
      : {};

  return {
    id: String(record.id || ''),
    teamId: String(record.teamId || teamIdFallback),
    type: (record.type as ActivityType) || 'SHIFT_UPDATED',
    actor,
    shiftId: record.shiftId ? String(record.shiftId) : null,
    swapRequestId: record.swapRequestId ? String(record.swapRequestId) : null,
    swapId: record.swapId ? String(record.swapId) : (record.swapRequestId ? String(record.swapRequestId) : null),
    summary,
    createdAt: record.createdAt ? new Date(String(record.createdAt)).toISOString() : new Date().toISOString(),
  };
}

/**
 * Formats activity api errors into user-friendly localized messages.
 */
export function formatActivityApiErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return strings.activity.loadErrorMessage;
  }

  const errObj = error as Partial<StructuredApiError>;
  switch (errObj.code) {
    case 'INVALID_CURSOR':
      return 'The feed cursor has expired. Pull down to refresh the latest activity.';
    case 'TEAM_NOT_FOUND':
    case 'FORBIDDEN':
      return 'You do not have access to view this team activity.';
    case 'DATABASE_UNAVAILABLE':
    case 'SHARD_UNAVAILABLE':
      return 'Team activity is temporarily unavailable. Please try again shortly.';
    case 'TOO_MANY_REQUESTS':
    case 'RATE_LIMITED':
      if (typeof errObj.retryAfterSeconds === 'number' && errObj.retryAfterSeconds > 0) {
        return `Too many requests. Try again in ${errObj.retryAfterSeconds} seconds.`;
      }
      return 'Too many requests. Please wait a moment and try again.';
    case 'NETWORK_ERROR':
      return 'Connection lost. Showing cached activity if available.';
    default:
      return errObj.message || strings.activity.loadErrorMessage;
  }
}

/**
 * 1. GET /v1/teams/:teamId/activity
 * Server-side cursor pagination (FR-055..FR-059).
 */
export async function fetchActivityFeed(
  teamId: string,
  options?: { limit?: number; cursor?: string }
): Promise<ApiClientResult<ActivityFeedResponse>> {
  if (!teamId || !teamId.trim()) {
    return {
      success: false,
      error: {
        code: 'INVALID_TEAM_ID',
        message: 'A valid team ID is required to fetch activity feed.',
        isUnavailable: false,
      },
    };
  }

  const params = new URLSearchParams();
  if (options?.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options?.cursor) {
    params.set('cursor', options.cursor);
  }

  const qs = params.toString();
  const path = `/v1/teams/${encodeURIComponent(teamId)}/activity${qs ? `?${qs}` : ''}`;

  const res = await apiRequest<{
    items?: unknown[];
    nextCursor?: string | null;
    hasMore?: boolean;
  }>(path, {
    method: 'GET',
    auth: true,
  });

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'ACTIVITY_LOAD_FAILED',
        message: strings.activity.loadErrorMessage,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  const rawItems = Array.isArray(res.data.items) ? res.data.items : [];
  const normalizedItems = rawItems.map((item) => normalizeActivityItem(item, teamId));

  return {
    success: true,
    status: res.status,
    data: {
      items: normalizedItems,
      nextCursor: res.data.nextCursor ?? null,
      hasMore: Boolean(res.data.hasMore),
    },
  };
}

