/**
 * Rota Mobile, Schedule Context & Workspace State Preservation
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4, 5.10 (FR-140 to FR-148), AR-25, AR-35
 *
 * Scoped to the active team workspace shell. Preserves calendar position,
 * selected date, active filter, and loaded shifts across tab transitions
 * without keeping inactive tab screens mounted in the DOM.
 *
 * Provides persistent offline upcoming shift hydration, write-through caching,
 * and a robust request-identity & monotonic timestamp freshness guard preventing
 * asynchronous hydration race conditions.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from 'react';
import { Shift, ScheduleFilter, ScheduleViewMode } from '../types/schedule';
import { useAuth } from './AuthContext';
import {
  saveOfflineUpcomingShifts,
  loadOfflineUpcomingShifts,
  HydratedShiftsResult,
} from '../services/offlineShiftStorage';

export interface SetShiftsOptions {
  serverTime?: string | null;
  skipPersist?: boolean;
  source?: 'server' | 'local';
}

export interface ScheduleFreshnessState {
  sessionId: number;
  currentUserId: string | null;
  currentTeamId: string | null;
  hasAppliedServerResponse: boolean;
  latestAppliedServerTime: string | null;
}

export interface HydrationRequestIdentity {
  sessionId: number;
  userId: string;
  teamId: string;
}

export type HydrationGuardDecision =
  | { canApply: true }
  | {
    canApply: false;
    reason:
    | 'SESSION_MISMATCH'
    | 'IDENTITY_MISMATCH'
    | 'SERVER_RESPONSE_ALREADY_APPLIED'
    | 'STALE_TIMESTAMP'
    | 'EMPTY_HYDRATION';
  };

/**
 * Pure, deterministic freshness guard governing asynchronous offline hydration.
 * Strictly guarantees:
 * 1. Offline hydration populates the schedule when no newer server response exists.
 * 2. An older disk read CANNOT overwrite a newer server response, including an empty response ([]).
 * 3. Identity switches (team or account) immediately reject pending reads from prior sessions.
 * 4. Stale hydration timestamps cannot overwrite newer backend server timestamps.
 */
export function evaluateHydrationFreshness(
  currentState: ScheduleFreshnessState,
  request: HydrationRequestIdentity,
  result: HydratedShiftsResult | null
): HydrationGuardDecision {
  // Guard 1: Session & Identity Match
  if (currentState.sessionId !== request.sessionId) {
    return { canApply: false, reason: 'SESSION_MISMATCH' };
  }
  if (
    currentState.currentUserId !== request.userId ||
    currentState.currentTeamId !== request.teamId
  ) {
    return { canApply: false, reason: 'IDENTITY_MISMATCH' };
  }

  // Guard 2: Fresh Server Response Precedence
  // A fresh server response (even an empty schedule []) always supersedes older offline disk data
  if (currentState.hasAppliedServerResponse) {
    return { canApply: false, reason: 'SERVER_RESPONSE_ALREADY_APPLIED' };
  }

  // Guard 3: Monotonic Server Timestamp Check
  if (
    result?.serverTime &&
    currentState.latestAppliedServerTime &&
    Date.parse(result.serverTime) <= Date.parse(currentState.latestAppliedServerTime)
  ) {
    return { canApply: false, reason: 'STALE_TIMESTAMP' };
  }

  if (!result || result.shifts.length === 0) {
    return { canApply: false, reason: 'EMPTY_HYDRATION' };
  }

  return { canApply: true };
}

export interface ScheduleContextType {
  viewMode: ScheduleViewMode;
  setViewMode: (mode: ScheduleViewMode) => void;
  anchorDate: Date;
  setAnchorDate: (date: Date) => void;
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;
  filter: ScheduleFilter;
  setFilter: (filter: ScheduleFilter) => void;
  shifts: Shift[];
  setShifts: (shifts: Shift[], options?: SetShiftsOptions) => void;
  isPreviewMode: boolean;
  setIsPreviewMode: (preview: boolean) => void;
  lastLoadedKey: string | null;
  setLastLoadedKey: (key: string | null) => void;
  lastServerTime: string | null;
  setLastServerTime: (time: string | null) => void;
  isOfflineCached: boolean;
  isStaleWarning: boolean;
  isHydratingOffline: boolean;
  hasAppliedServerResponse: boolean;
  hydrateOfflineShifts: () => Promise<HydratedShiftsResult | null>;
  resetScheduleState: () => void;
}

const ScheduleContext = createContext<ScheduleContextType | undefined>(undefined);

export const ScheduleProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user, activeTeam } = useAuth();
  const [viewMode, setViewMode] = useState<ScheduleViewMode>('week');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const [shifts, setShiftsState] = useState<Shift[]>([]);
  const [isPreviewMode, setIsPreviewMode] = useState<boolean>(false);
  const [lastLoadedKey, setLastLoadedKey] = useState<string | null>(null);
  const [lastServerTime, setLastServerTime] = useState<string | null>(null);
  const [isOfflineCached, setIsOfflineCached] = useState<boolean>(false);
  const [isStaleWarning, setIsStaleWarning] = useState<boolean>(false);
  const [isHydratingOffline, setIsHydratingOffline] = useState<boolean>(false);
  const [hasAppliedServerResponse, setHasAppliedServerResponse] = useState<boolean>(false);

  // Monotonic generation and identity tracking guards against asynchronous race conditions
  const activeSessionIdRef = useRef<number>(0);
  const latestAppliedServerTimeRef = useRef<string | null>(null);
  const hasAppliedServerResponseRef = useRef<boolean>(false);

  const hydrateOfflineShifts = useCallback(async (): Promise<HydratedShiftsResult | null> => {
    const currentUserId = user?.id;
    const currentTeamId = activeTeam?.teamId;
    if (!currentUserId || !currentTeamId) {
      return null;
    }

    const currentSessionId = activeSessionIdRef.current;
    const requestIdentity: HydrationRequestIdentity = {
      sessionId: currentSessionId,
      userId: currentUserId,
      teamId: currentTeamId,
    };

    setIsHydratingOffline(true);

    try {
      const result = await loadOfflineUpcomingShifts(currentUserId, currentTeamId);

      const decision = evaluateHydrationFreshness(
        {
          sessionId: activeSessionIdRef.current,
          currentUserId: user?.id ?? null,
          currentTeamId: activeTeam?.teamId ?? null,
          hasAppliedServerResponse: hasAppliedServerResponseRef.current,
          latestAppliedServerTime: latestAppliedServerTimeRef.current,
        },
        requestIdentity,
        result
      );

      if (!decision.canApply) {
        return null;
      }

      if (result && result.shifts.length > 0) {
        setShiftsState(result.shifts);
        if (result.serverTime) {
          setLastServerTime(result.serverTime);
          latestAppliedServerTimeRef.current = result.serverTime;
        }
        setIsOfflineCached(true);
        setIsStaleWarning(result.isStale);
        return result;
      }
      return null;
    } finally {
      setIsHydratingOffline(false);
    }
  }, [user?.id, activeTeam?.teamId]);

  // Synchronize generation token on user or team change and initiate hydration
  useEffect(() => {
    activeSessionIdRef.current += 1;
    hasAppliedServerResponseRef.current = false;
    latestAppliedServerTimeRef.current = null;
    setHasAppliedServerResponse(false);
    void hydrateOfflineShifts();
  }, [user?.id, activeTeam?.teamId, hydrateOfflineShifts]);

  const setShifts = useCallback(
    (newShifts: Shift[], options?: SetShiftsOptions) => {
      // Any write accompanied by serverTime or source='server' establishes a fresh server response
      if (options?.serverTime || options?.source === 'server') {
        hasAppliedServerResponseRef.current = true;
        setHasAppliedServerResponse(true);
      }

      if (options?.serverTime) {
        const incomingMs = Date.parse(options.serverTime);
        const currentMs = latestAppliedServerTimeRef.current
          ? Date.parse(latestAppliedServerTimeRef.current)
          : NaN;

        // Monotonic timestamp update: only record if strictly newer or initial
        if (!Number.isFinite(currentMs) || incomingMs >= currentMs) {
          latestAppliedServerTimeRef.current = options.serverTime;
          setLastServerTime(options.serverTime);
        }
      }

      setShiftsState(newShifts);
      setIsOfflineCached(false);

      if (!isPreviewMode && !options?.skipPersist && user?.id && activeTeam?.teamId) {
        void saveOfflineUpcomingShifts(
          user.id,
          activeTeam.teamId,
          newShifts,
          options?.serverTime ?? lastServerTime
        );
      }
    },
    [isPreviewMode, user?.id, activeTeam?.teamId, lastServerTime]
  );

  const resetScheduleState = useCallback(() => {
    activeSessionIdRef.current += 1;
    latestAppliedServerTimeRef.current = null;
    hasAppliedServerResponseRef.current = false;
    setHasAppliedServerResponse(false);
    const now = new Date();
    setViewMode('week');
    setAnchorDate(now);
    setSelectedDate(now);
    setFilter('all');
    setShiftsState([]);
    setIsPreviewMode(false);
    setLastLoadedKey(null);
    setLastServerTime(null);
    setIsOfflineCached(false);
    setIsStaleWarning(false);
  }, []);

  return (
    <ScheduleContext.Provider
      value={{
        viewMode,
        setViewMode,
        anchorDate,
        setAnchorDate,
        selectedDate,
        setSelectedDate,
        filter,
        setFilter,
        shifts,
        setShifts,
        isPreviewMode,
        setIsPreviewMode,
        lastLoadedKey,
        setLastLoadedKey,
        lastServerTime,
        setLastServerTime,
        isOfflineCached,
        isStaleWarning,
        isHydratingOffline,
        hasAppliedServerResponse,
        hydrateOfflineShifts,
        resetScheduleState,
      }}
    >
      {children}
    </ScheduleContext.Provider>
  );
};

export const useSchedule = (): ScheduleContextType => {
  const context = useContext(ScheduleContext);
  if (!context) {
    throw new Error('useSchedule must be used within a ScheduleProvider');
  }
  return context;
};
