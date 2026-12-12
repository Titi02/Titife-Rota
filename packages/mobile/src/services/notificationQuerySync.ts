/**
 * Rota Mobile — Scoped Push Notification Query Synchronization (P1-4)
 *
 * Invalidates relevant TanStack Query caches when an authenticated push
 * notification arrives in the foreground (or is tapped), strictly scoped to
 * the authenticated user and an authorized workspace team membership.
 */

import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../state/queryClient';
import type { ValidatedNotificationPayload } from './notificationService';

export interface NotificationSyncContext {
  queryClient: QueryClient;
  currentUserId: string | null | undefined;
  memberTeamIds: readonly string[];
  activeTeamId?: string | null;
  refreshUserProfileAndTeams?: () => Promise<void> | void;
}

export interface NotificationSyncResult {
  synced: boolean;
  reason?: 'UNAUTHENTICATED' | 'RECIPIENT_MISMATCH' | 'UNAUTHORIZED_TEAM' | 'NO_TEAM_SCOPE';
  invalidatedKeys: string[];
}

export async function syncQueriesForNotificationPayload(
  payload: ValidatedNotificationPayload,
  ctx: NotificationSyncContext
): Promise<NotificationSyncResult> {
  if (!ctx.currentUserId) {
    return { synced: false, reason: 'UNAUTHENTICATED', invalidatedKeys: [] };
  }

  if (payload.recipientUserId && payload.recipientUserId !== ctx.currentUserId) {
    return { synced: false, reason: 'RECIPIENT_MISMATCH', invalidatedKeys: [] };
  }

  const targetTeamId = payload.teamId ?? ctx.activeTeamId ?? null;
  if (!targetTeamId) {
    return { synced: false, reason: 'NO_TEAM_SCOPE', invalidatedKeys: [] };
  }

  if (!ctx.memberTeamIds.includes(targetTeamId)) {
    return { synced: false, reason: 'UNAUTHORIZED_TEAM', invalidatedKeys: [] };
  }

  const tasks: Array<Promise<unknown>> = [];
  const invalidatedKeys: string[] = [];

  const queueInvalidate = (queryKey: readonly unknown[], label: string) => {
    invalidatedKeys.push(label);
    tasks.push(ctx.queryClient.invalidateQueries({ queryKey }));
  };

  // Always keep workspace metadata (role / accessState) and Activity feed fresh
  queueInvalidate(queryKeys.teamDetails(targetTeamId), 'teamDetails');
  queueInvalidate(queryKeys.activity(targetTeamId), 'activity');

  const upperType = (payload.type ?? '').toUpperCase();

  if (
    payload.category === 'SWAPS' ||
    Boolean(payload.swapId) ||
    upperType.startsWith('SWAP_')
  ) {
    queueInvalidate(queryKeys.swapsAll(targetTeamId), 'swapsAll');
    queueInvalidate(['shifts', targetTeamId], 'shifts');
    queueInvalidate(['upcomingShifts', targetTeamId], 'upcomingShifts');
    if (payload.swapId) {
      queueInvalidate(queryKeys.swapDetail(targetTeamId, payload.swapId), 'swapDetail');
    }
    if (payload.shiftId) {
      queueInvalidate(queryKeys.shiftDetail(targetTeamId, payload.shiftId), 'shiftDetail');
    }
  } else if (
    payload.category === 'SHIFTS' ||
    Boolean(payload.shiftId) ||
    upperType.startsWith('SHIFT_')
  ) {
    queueInvalidate(['shifts', targetTeamId], 'shifts');
    queueInvalidate(['upcomingShifts', targetTeamId], 'upcomingShifts');
    queueInvalidate(queryKeys.swapsAll(targetTeamId), 'swapsAll');
    if (payload.shiftId) {
      queueInvalidate(queryKeys.shiftDetail(targetTeamId, payload.shiftId), 'shiftDetail');
    }
  } else if (payload.category === 'BILLING' || upperType.startsWith('BILLING_')) {
    queueInvalidate(['billing', targetTeamId], 'billing');
    if (ctx.refreshUserProfileAndTeams) {
      tasks.push(Promise.resolve(ctx.refreshUserProfileAndTeams()));
    }
  } else {
    // Role, membership, or invite notifications
    queueInvalidate(queryKeys.teamMembers(targetTeamId), 'teamMembers');
    queueInvalidate(queryKeys.teamInvitesAll(targetTeamId), 'teamInvitesAll');
    if (ctx.refreshUserProfileAndTeams) {
      tasks.push(Promise.resolve(ctx.refreshUserProfileAndTeams()));
    }
  }

  await Promise.allSettled(tasks);
  return { synced: true, invalidatedKeys };
}
