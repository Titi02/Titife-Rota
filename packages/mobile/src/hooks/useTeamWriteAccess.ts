/**
 * Rota Mobile — Authoritative subscription write gate
 * Authority: PRD Section 10.2; BUG-036
 *
 * Centralizes the fail-closed teamDetails query so restricted-write screens do
 * not authorize actions from stale/session-cached subscription state, while
 * automatically refreshing stale entitlement data on focused screens without
 * infinite refetch loops or redundant background requests.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from './useNetworkStatus';
import { getTeamDetails } from '../services/teamApi';
import { queryKeys } from '../state/queryClient';
import {
  TEAM_ACCESS_MAX_FRESHNESS_MS,
  UserRole,
  decideTeamAccessAutoRefresh,
  getTeamAccessRefreshTracker,
  resetTeamAccessRefreshTracker,
  resolveTeamWriteAccessState,
  tryNormalizeRole,
} from '../utils/roles';

export { resetTeamAccessRefreshTracker };

export function useTeamWriteAccess() {
  const {
    activeTeam,
    syncActiveTeamAccessState,
    syncActiveTeamMembership,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { isOffline } = useNetworkStatus();
  const isFocused = useIsFocused();
  const wasFocusedRef = useRef<boolean>(false);
  const revocationHandledForTeamRef = useRef<string | null>(null);
  const [freshnessTick, setFreshnessTick] = useState(0);
  const teamId = activeTeam?.teamId ?? '';

  const teamDetailsQuery = useQuery({
    queryKey: queryKeys.teamDetails(teamId),
    queryFn: async () => {
      if (!teamId) return null;
      const res = await getTeamDetails(teamId);
      if (!res.success || !res.data) {
        const err = new Error(res.error?.message || 'Unable to verify workspace access') as Error & {
          status?: number;
          code?: string;
        };
        err.status = res.status ?? res.error?.status;
        err.code = res.error?.code;
        throw err;
      }
      return res.data;
    },
    enabled: Boolean(teamId),
  });

  const {
    data,
    dataUpdatedAt,
    isLoading,
    isPending,
    isFetching,
    isStale,
    isError,
    error,
    refetch,
  } = teamDetailsQuery;

  // Authoritative workspace membership revocation check (P0-4):
  // Only trigger on confirmed 403/404 authorization/not-found errors — NEVER on network/5xx errors.
  useEffect(() => {
    if (!teamId || !isError || !error || isOffline) {
      if (!isError && revocationHandledForTeamRef.current === teamId) {
        revocationHandledForTeamRef.current = null;
      }
      return;
    }
    const errObj = error as { status?: number; code?: string };
    const isConfirmedRemoval =
      errObj.status === 403 ||
      errObj.status === 404 ||
      errObj.code === 'FORBIDDEN' ||
      errObj.code === 'TEAM_NOT_FOUND';

    if (isConfirmedRemoval && revocationHandledForTeamRef.current !== teamId) {
      revocationHandledForTeamRef.current = teamId;
      void refreshUserProfileAndTeams?.();
    }
  }, [teamId, isError, error, isOffline, refreshUserProfileAndTeams]);

  // Automatically refresh stale team entitlement data on the currently focused screen,
  // with per-team cooldown and per-cycle deduplication to prevent loops or request storms.
  useEffect(() => {
    const wasFocused = wasFocusedRef.current;
    wasFocusedRef.current = isFocused;

    if (!teamId) return;

    const tracker = getTeamAccessRefreshTracker(teamId);
    const nowMs = Date.now();
    const decision = decideTeamAccessAutoRefresh({
      teamId,
      isFocused,
      wasFocused,
      isOffline,
      isFetching,
      isStale,
      isError,
      hasData: Boolean(data),
      dataUpdatedAt,
      nowMs,
      lastAttemptAtMs: tracker.lastAttemptAtMs,
      lastStaleCycleKey: tracker.lastStaleCycleKey,
    });

    if (decision.shouldRefetch) {
      tracker.lastAttemptAtMs = nowMs;
      tracker.lastStaleCycleKey = decision.cycleKey;
      void refetch();
    }
  }, [
    teamId,
    isFocused,
    isOffline,
    isFetching,
    isStale,
    isError,
    data,
    dataUpdatedAt,
    refetch,
  ]);

  // Keep shared AuthContext activeTeam status AND role synchronized whenever fresh server
  // teamDetails confirm an entitlement or role change (e.g. promotion/demotion or payment).
  useEffect(() => {
    if (!teamId || !data || data.teamId !== teamId) {
      return;
    }
    const nextAccessState =
      data.accessState && data.accessState !== 'UNKNOWN' ? data.accessState : undefined;
    const nextRole = tryNormalizeRole(data.myRole) ?? undefined;
    const accessChanged = Boolean(
      nextAccessState && activeTeam?.teamId === teamId && activeTeam.accessState !== nextAccessState
    );
    const roleChanged = Boolean(
      nextRole && activeTeam?.teamId === teamId && activeTeam.role !== nextRole
    );

    if (accessChanged || roleChanged) {
      if (syncActiveTeamMembership) {
        syncActiveTeamMembership(teamId, {
          ...(roleChanged ? { role: nextRole } : {}),
          ...(accessChanged ? { accessState: nextAccessState } : {}),
        });
      } else if (accessChanged && nextAccessState) {
        syncActiveTeamAccessState?.(teamId, nextAccessState);
      }
    }
  }, [
    teamId,
    data,
    activeTeam?.teamId,
    activeTeam?.accessState,
    activeTeam?.role,
    syncActiveTeamAccessState,
    syncActiveTeamMembership,
  ]);

  // Deterministically fail closed if the permitted freshness window expires
  // without a successful background refresh renewing `dataUpdatedAt`.
  useEffect(() => {
    if (!teamId || dataUpdatedAt <= 0 || isError) return;
    const remainingMs = dataUpdatedAt + TEAM_ACCESS_MAX_FRESHNESS_MS - Date.now();
    if (remainingMs <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      setFreshnessTick((tick) => tick + 1);
    }, remainingMs + 50);
    return () => clearTimeout(timer);
  }, [teamId, dataUpdatedAt, isError]);

  const retryVerification = useCallback(async () => {
    if (!teamId || isOffline) return;
    const tracker = getTeamAccessRefreshTracker(teamId);
    tracker.lastAttemptAtMs = Date.now();
    tracker.lastStaleCycleKey = `${teamId}:${dataUpdatedAt}`;
    await refetch();
  }, [teamId, isOffline, dataUpdatedAt, refetch]);

  const accessState = useMemo(() => {
    void freshnessTick;
    return resolveTeamWriteAccessState({
      sessionTeamId: teamId || null,
      teamDetails: data,
      isLoading,
      isPending,
      isFetching,
      isStale,
      isError,
      dataUpdatedAt,
      nowMs: Date.now(),
    });
  }, [
    teamId,
    data,
    isLoading,
    isPending,
    isFetching,
    isStale,
    isError,
    dataUpdatedAt,
    freshnessTick,
  ]);

  const effectiveRole: UserRole =
    tryNormalizeRole(data?.myRole) ?? activeTeam?.role ?? 'Staff';

  return {
    ...accessState,
    effectiveRole,
    retryVerification,
    teamDetailsQuery,
  };
}
