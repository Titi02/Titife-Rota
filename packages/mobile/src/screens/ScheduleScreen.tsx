/**
 * Rota Mobile, ScheduleScreen (redesign: design-reference Schedule, ScheduleWeek, ScheduleMonth)
 * One screen, three modes driven by ScheduleContext.viewMode (no extra routes):
 * - Day: greeting header, Day/Week/Month control, scope chips, week strip with shift dots,
 *   day summary card with Shifts and Hours, then shift cards
 * - Week: week header, Shifts/Hours/Mine stat tiles, day-by-day agenda
 * - Month: month grid with up to three dots per day, then the selected day's shifts
 * Fetching, caching, offline handling, scopes, roles and navigation are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 (FR-041 to FR-053) & 12
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFloatingTabBarInset } from '../components/ui/BottomTabBar';
import { useIsFocused } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, Plus } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { useAppStore } from '../state/appStore';
import { CalendarDay, MonthCalendarCell, ScheduleFilter, Shift } from '../types/schedule';
import {
  calculateShiftDuration,
  calculateShiftHoursOnDay,
  determineShiftStatus,
  formatCalendarDateFromKey,
  formatCalendarShortTitle,
  formatDateKey,
  formatDateKeyInTimeZone,
  formatLastUpdatedLabel,
  formatShiftTimes,
  formatWeekRangeLabel,
  getDayFetchWindow,
  getMondayToSundayWeek,
  getMonthCalendarGrid,
  getMonthFetchWindow,
  getTodayDateInTimeZone,
  getWeekFetchWindow,
  isCacheStaleBeyond24Hours,
  isSameCalendarDay,
  isSameCalendarDayInTimeZone,
  isShiftIntersectingDay,
  parseDateKey,
} from '../utils/dateUtils';
import { fetchTeamShifts, fetchUpcomingShifts } from '../services/scheduleApi';
import { getDevPreviewShifts } from '../fixtures/scheduleFixtures';
import { DateRibbon } from '../components/schedule/DateRibbon';
import { MonthCalendarGrid } from '../components/schedule/MonthCalendarGrid';
import { ShiftCard } from '../components/ui/ShiftCard';
import { GreetingHeader } from '../components/ui/ScreenHeader';
import { SegmentedTabsLink } from '../components/ui/SegmentedTabsLink';
import { StatTile } from '../components/ui/StatTile';
import { PeriodHeader } from '../components/ui/PeriodHeader';
import {
  WeekAgenda,
  AgendaDay,
  AgendaItem,
  AgendaItemProps,
  WeekDayHeader,
  WeekEmptyDay,
} from '../components/ui/WeekAgenda';
import { Banner } from '../components/ui/Banner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, layout, shadows, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { roleBarColor } from '../theme/colors';
import { isManagerOrOwnerRole } from '../utils/roles';
import { strings } from '../strings/en';

declare const __DEV__: boolean;

export type ScheduleRowItem =
  | {
    type: 'day_shift';
    id: string;
    shift: Shift;
  }
  | {
    type: 'week_day_header';
    id: string;
    dayKey: string;
    weekday: string;
    dayNumber: number;
    label: string;
    isToday?: boolean;
    countLabel?: string;
    isFirst: boolean;
  }
  | {
    type: 'week_shift_item';
    id: string;
    dayKey: string;
    itemProps: AgendaItemProps;
  }
  | {
    type: 'week_empty_day';
    id: string;
    dayKey: string;
    emptyText: string;
  };

export const ScheduleScreen: React.FC = () => {
  const tabBarInset = useFloatingTabBarInset();
  const {
    activeTeam,
    user,
    userTimeZone,
    navigateToShift,
    navigateToEditShift,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const isFocused = useIsFocused();
  const showToast = useAppStore((s) => s.showToast);
  const dismissedBannerTeamId = useAppStore((s) => s.dismissedSubscriptionBannerTeamId);

  // BUG-036 & P1-6: single authoritative teamDetails query shared across entitlement gate, role, and screen
  const {
    isRestricted: isWorkspaceRestricted,
    isConfirmedRestricted,
    effectiveRole,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const {
    viewMode,
    setViewMode,
    anchorDate,
    setAnchorDate,
    selectedDate,
    setSelectedDate,
    filter,
    setFilter,
    shifts: cachedShifts,
    setShifts: setCachedShifts,
    isPreviewMode,
    setIsPreviewMode,
    lastServerTime: contextServerTime,
  } = useSchedule();

  const [lastServerTime, setLastServerTimeState] = useState<string | null>(contextServerTime);

  useEffect(() => {
    if (contextServerTime && !lastServerTime) {
      setLastServerTimeState(contextServerTime);
    }
  }, [contextServerTime, lastServerTime]);

  const setLastServerTime = useCallback((time: string | null) => {
    setLastServerTimeState(time);
  }, []);
  const [isManualRefreshing, setIsManualRefreshing] = useState<boolean>(false);
  const hasUserNavigatedDateRef = useRef<boolean>(false);

  const todayInTz = useMemo(
    () => getTodayDateInTimeZone(userTimeZone),
    [userTimeZone]
  );

  useEffect(() => {
    hasUserNavigatedDateRef.current = false;
  }, [activeTeam?.teamId]);

  useEffect(() => {
    if (!hasUserNavigatedDateRef.current) {
      setAnchorDate(todayInTz);
      setSelectedDate(todayInTz);
    }
  }, [todayInTz, setAnchorDate, setSelectedDate]);

  const weekDays = useMemo(() => {
    return getMondayToSundayWeek(anchorDate, selectedDate, todayInTz);
  }, [anchorDate, selectedDate, todayInTz]);

  const mondayDate = weekDays[0]?.date || anchorDate;
  const sundayDate = weekDays[6]?.date || anchorDate;

  const fetchWindow = useMemo(() => {
    if (viewMode === 'day') {
      return getDayFetchWindow(selectedDate, userTimeZone);
    }
    if (viewMode === 'month') {
      return getMonthFetchWindow(anchorDate, userTimeZone);
    }
    return getWeekFetchWindow(mondayDate, sundayDate, userTimeZone);
  }, [viewMode, selectedDate, anchorDate, mondayDate, sundayDate, userTimeZone]);

  const windowKey = `${formatDateKey(fetchWindow.from)}:${formatDateKey(fetchWindow.to)}:${userTimeZone}`;
  const isUpcomingScope = filter === 'upcoming';

  const calendarQuery = useQuery({
    queryKey: [
      'shifts',
      activeTeam?.teamId,
      viewMode,
      windowKey,
      filter === 'mine' ? user?.id : 'all',
    ],
    queryFn: async () => {
      if (!activeTeam?.teamId) {
        return { shifts: [] as Shift[], serverTime: undefined as string | undefined };
      }
      const res = await fetchTeamShifts(
        activeTeam.teamId,
        fetchWindow.from,
        fetchWindow.to,
        filter === 'mine' ? user?.id : undefined
      );
      if (!res.success || !res.data) {
        const err = new Error(res.error?.message || 'Unable to load schedule.') as Error & {
          isUnavailable?: boolean;
          status?: number;
          code?: string;
        };
        err.isUnavailable = res.error?.isUnavailable;
        err.status = res.error?.status;
        err.code = res.error?.code;
        throw err;
      }
      return { shifts: res.data, serverTime: res.serverTime };
    },
    enabled: Boolean(activeTeam?.teamId && !isPreviewMode && !isUpcomingScope),
  });

  const upcomingQuery = useQuery({
    queryKey: ['upcomingShifts', activeTeam?.teamId],
    queryFn: async () => {
      if (!activeTeam?.teamId) {
        return { shifts: [] as Shift[], serverTime: undefined as string | undefined };
      }
      const res = await fetchUpcomingShifts(activeTeam.teamId);
      if (!res.success || !res.data) {
        const err = new Error(res.error?.message || 'Unable to load upcoming shifts.');
        (err as Error & { isUnavailable?: boolean }).isUnavailable =
          res.error?.isUnavailable;
        throw err;
      }
      return { shifts: res.data, serverTime: res.serverTime };
    },
    enabled: Boolean(activeTeam?.teamId && !isPreviewMode && isUpcomingScope),
  });

  const activeQuery = isUpcomingScope ? upcomingQuery : calendarQuery;

  useEffect(() => {
    if (!isPreviewMode && !isUpcomingScope && calendarQuery.data) {
      const serverTime = calendarQuery.data.serverTime || new Date().toISOString();
      setLastServerTime(serverTime);
      setCachedShifts(calendarQuery.data.shifts, { serverTime, source: 'server' });
    } else if (!isPreviewMode && isUpcomingScope && upcomingQuery.data?.serverTime) {
      setLastServerTime(upcomingQuery.data.serverTime);
    }
  }, [isPreviewMode, isUpcomingScope, calendarQuery.data, upcomingQuery.data, setCachedShifts, setLastServerTime]);

  useFocusRefetch(
    useCallback(() => {
      if (!isPreviewMode && activeTeam?.teamId) {
        void Promise.all([
          activeQuery.refetch(),
          teamDetailsQuery.refetch(),
        ]);
      }
    }, [isPreviewMode, activeTeam?.teamId, activeQuery, teamDetailsQuery]),
    {
      enabled: Boolean(activeTeam?.teamId && !isPreviewMode),
      isOffline,
      refetchIntervalMs: 60_000,
    }
  );

  const handleRefresh = useCallback(async () => {
    if (isPreviewMode || isOffline) return;
    setIsManualRefreshing(true);
    try {
      await Promise.all([
        activeQuery.refetch(),
        teamDetailsQuery.refetch(),
      ]);
    } finally {
      setIsManualRefreshing(false);
    }
  }, [isPreviewMode, isOffline, activeQuery, teamDetailsQuery]);

  useAppForegroundEffect(
    useCallback(() => {
      if (!isPreviewMode && !isOffline && activeTeam?.teamId) {
        void Promise.all([
          activeQuery.refetch(),
          teamDetailsQuery.refetch(),
        ]);
      }
    }, [isPreviewMode, isOffline, activeTeam?.teamId, activeQuery, teamDetailsQuery]),
    useMemo(
      () => ({
        scope: activeTeam?.teamId ? `team:${activeTeam.teamId}:schedule` : undefined,
        enabled: isFocused,
      }),
      [activeTeam?.teamId, isFocused]
    )
  );

  const handleTogglePreview = () => {
    if (typeof __DEV__ !== 'undefined' && !__DEV__) return;

    if (!isPreviewMode) {
      const fixtures = getDevPreviewShifts(
        mondayDate,
        activeTeam?.teamId || 'team-1',
        user?.id || 'dev-user-1'
      );
      setCachedShifts(fixtures, { skipPersist: true, source: 'local' });
      setIsPreviewMode(true);
    } else {
      setIsPreviewMode(false);
      setCachedShifts([], { skipPersist: true, source: 'local' });
      void activeQuery.refetch();
    }
  };

  const handlePrevDay = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() - 1
    );
    setSelectedDate(prev);
    setAnchorDate(prev);
  }, [selectedDate, setSelectedDate, setAnchorDate]);

  const handleNextDay = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() + 1
    );
    setSelectedDate(next);
    setAnchorDate(next);
  }, [selectedDate, setSelectedDate, setAnchorDate]);

  const handlePrevWeek = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate() - 7
    );
    setAnchorDate(prev);
    setSelectedDate(prev);
  }, [anchorDate, setAnchorDate, setSelectedDate]);

  const handleNextWeek = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate() + 7
    );
    setAnchorDate(next);
    setSelectedDate(next);
  }, [anchorDate, setAnchorDate, setSelectedDate]);

  const handlePrevMonth = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1);
    setAnchorDate(prev);
    setSelectedDate(prev);
  }, [anchorDate, setAnchorDate, setSelectedDate]);

  const handleNextMonth = useCallback(() => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1);
    setAnchorDate(next);
    setSelectedDate(next);
  }, [anchorDate, setAnchorDate, setSelectedDate]);

  const handleToday = useCallback(() => {
    hasUserNavigatedDateRef.current = false;
    const today = getTodayDateInTimeZone(userTimeZone);
    setAnchorDate(today);
    setSelectedDate(today);
  }, [userTimeZone, setAnchorDate, setSelectedDate]);

  const handleSelectWeekDay = useCallback((day: CalendarDay) => {
    hasUserNavigatedDateRef.current = true;
    setSelectedDate(day.date);
    setAnchorDate(day.date);
  }, [setSelectedDate, setAnchorDate]);

  const handleSelectMonthCell = useCallback((cell: MonthCalendarCell) => {
    hasUserNavigatedDateRef.current = true;
    setSelectedDate(cell.date);
    if (!cell.isCurrentMonth) {
      setAnchorDate(new Date(cell.date.getFullYear(), cell.date.getMonth(), 1));
    }
  }, [setSelectedDate, setAnchorDate]);

  const sourceShifts = useMemo(() => {
    if (isPreviewMode) return cachedShifts;
    if (activeQuery.data?.shifts) return activeQuery.data.shifts;
    // Never render cached shifts from a removed/unauthorized workspace (P0-4)
    const queryErr = activeQuery.error as { status?: number; code?: string } | null;
    const isRevokedError = Boolean(
      queryErr &&
      (queryErr.status === 403 ||
        queryErr.status === 404 ||
        queryErr.code === 'FORBIDDEN' ||
        queryErr.code === 'TEAM_NOT_FOUND')
    );
    if (isRevokedError) return [];
    // Never leak calendar day/week cachedShifts into the Upcoming scope while loading
    if (isUpcomingScope) return [];
    return cachedShifts;
  }, [isPreviewMode, isUpcomingScope, activeQuery.data, activeQuery.error, cachedShifts]);

  const monthCells = useMemo(() => {
    if (viewMode !== 'month') return [];
    const scopedForGrid =
      filter === 'mine'
        ? sourceShifts.filter((s) => s.assigneeUserId === user?.id)
        : sourceShifts;
    return getMonthCalendarGrid(
      anchorDate,
      selectedDate,
      scopedForGrid,
      user?.id,
      userTimeZone,
      todayInTz
    );
  }, [viewMode, filter, sourceShifts, anchorDate, selectedDate, user?.id, userTimeZone, todayInTz]);

  const visibleShifts = useMemo(() => {
    if (isUpcomingScope) {
      const nowMs = Date.now();
      return sourceShifts
        .filter((s) =>
          isPreviewMode
            ? s.assigneeUserId === (user?.id || 'dev-user-1') &&
            Date.parse(s.endsAt) >= nowMs
            : Date.parse(s.endsAt) >= nowMs
        )
        .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    }

    const selectedDateKey = formatDateKey(selectedDate);
    return sourceShifts.filter((shift) => {
      const matchesDay = isShiftIntersectingDay(
        shift.startsAt,
        shift.endsAt,
        selectedDateKey,
        userTimeZone
      );
      if (!matchesDay) return false;
      if (filter === 'mine') {
        return shift.assigneeUserId === user?.id;
      }
      return true;
    });
  }, [isUpcomingScope, isPreviewMode, sourceShifts, selectedDate, userTimeZone, filter, user?.id]);

  const isLoadingInitial = !isPreviewMode && activeQuery.isLoading && sourceShifts.length === 0;
  const queryErrorMessage =
    !isPreviewMode && activeQuery.error
      ? activeQuery.error instanceof Error
        ? activeQuery.error.message
        : strings.schedule.refreshFailed
      : null;

  const isOwnerOrManager = isManagerOrOwnerRole(effectiveRole);
  const isDismissedNoSub =
    Boolean(activeTeam?.teamId) &&
    activeTeam?.status === 'no_subscription' &&
    dismissedBannerTeamId === activeTeam?.teamId;
  const hasTopShellBanner = Boolean(
    activeTeam?.status && activeTeam.status !== 'active' && !isDismissedNoSub
  );
  const lastUpdatedText = formatLastUpdatedLabel(lastServerTime, userTimeZone);
  const isStaleWarning = isCacheStaleBeyond24Hours(lastServerTime);

  const selectedDayTitle = isUpcomingScope
    ? strings.schedule.upcomingTitle
    : formatCalendarShortTitle(selectedDate);

  // ----- Presentation-only derivations (no fetching or business rules) -----
  const scopedShifts = useMemo(
    () => (filter === 'mine' ? sourceShifts.filter((s) => s.assigneeUserId === user?.id) : sourceShifts),
    [filter, sourceShifts, user?.id]
  );

  const shiftDateKeys = useMemo(() => {
    const keys = new Set<string>();
    scopedShifts.forEach((shift) => {
      weekDays.forEach((day) => {
        if (isShiftIntersectingDay(shift.startsAt, shift.endsAt, day.dateString, userTimeZone)) {
          keys.add(day.dateString);
        }
      });
    });
    return keys;
  }, [scopedShifts, weekDays, userTimeZone]);

  const isWeekMode = viewMode === 'week' && !isUpcomingScope;

  const selectedDateKey = useMemo(() => formatDateKey(selectedDate), [selectedDate]);

  const visibleShiftsHours = useMemo(() => {
    const seenIds = new Set<string>();
    return visibleShifts.reduce((total, shift) => {
      if (seenIds.has(shift.id)) return total;
      seenIds.add(shift.id);
      // P1-8: In Day/Month views, count only the hours intersecting the selected calendar day
      // so overnight shifts split accurately across Day 1 and Day 2 without double-counting.
      if (!isUpcomingScope) {
        return total + calculateShiftHoursOnDay(shift.startsAt, shift.endsAt, selectedDateKey, userTimeZone);
      }
      const ms = Date.parse(shift.endsAt) - Date.parse(shift.startsAt);
      return total + (Number.isFinite(ms) && ms > 0 ? ms / 3600000 : 0);
    }, 0);
  }, [visibleShifts, isUpcomingScope, selectedDateKey, userTimeZone]);

  const weekShifts = useMemo(
    () =>
      scopedShifts.filter((shift) =>
        weekDays.some((day) => isShiftIntersectingDay(shift.startsAt, shift.endsAt, day.dateString, userTimeZone))
      ),
    [scopedShifts, weekDays, userTimeZone]
  );

  const weekShiftsHours = useMemo(() => {
    const seenIds = new Set<string>();
    return weekShifts.reduce((total, shift) => {
      if (seenIds.has(shift.id)) return total;
      seenIds.add(shift.id);
      const ms = Date.parse(shift.endsAt) - Date.parse(shift.startsAt);
      return total + (Number.isFinite(ms) && ms > 0 ? ms / 3600000 : 0);
    }, 0);
  }, [weekShifts]);

  const weekMineShiftsCount = useMemo(
    () => weekShifts.filter((shift) => shift.assigneeUserId === user?.id).length,
    [weekShifts, user?.id]
  );

  const weekAgendaDays: AgendaDay[] = useMemo(
    () =>
      weekDays.map((day) => {
        const dayShifts = weekShifts
          .filter((shift) => isShiftIntersectingDay(shift.startsAt, shift.endsAt, day.dateString, userTimeZone))
          .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
        return {
          key: day.dateString,
          weekday: strings.schedule.weekdayShort(day.date),
          dayNumber: day.dayNumber,
          label: formatCalendarShortTitle(day.date),
          isToday: day.isToday,
          countLabel: dayShifts.length > 0 ? strings.ui.dayShiftCount(dayShifts.length) : undefined,
          emptyText: strings.schedule.noShiftsScheduled,
          items: dayShifts.map((shift) => {
            const { timeRange, endTime, isOvernight, endDateFormatted } = formatShiftTimes(
              shift.startsAt,
              shift.endsAt,
              userTimeZone
            );
            const startDateKey = formatDateKeyInTimeZone(shift.startsAt, userTimeZone);
            const isContinuation = Boolean(
              isOvernight && startDateKey && startDateKey !== day.dateString
            );
            const status = determineShiftStatus(shift.startsAt, shift.endsAt);
            const title = shift.station || shift.title || shift.assigneeName;
            const displayTime = isContinuation
              ? strings.shifts.continuesUntil(formatCalendarDateFromKey(startDateKey).shortDate, endTime)
              : isOvernight && endDateFormatted
                ? `${timeRange} (ends ${endDateFormatted})`
                : timeRange;
            return {
              key: `${shift.id}-${day.dateString}`,
              title,
              meta: title === shift.assigneeName ? displayTime : `${displayTime}, ${shift.assigneeName}`,
              barColor: roleBarColor(shift.station || shift.title || shift.assigneeName, theme),
              statusLabel:
                status === 'in_progress'
                  ? strings.shifts.inProgress
                  : status === 'completed'
                    ? strings.shifts.completed
                    : strings.shifts.scheduled,
              statusVariant: status === 'in_progress' ? 'info' : status === 'completed' ? 'neutral' : 'brand',
              onPress: () => navigateToShift(shift),
              accessibilityLabel: `${title}, ${displayTime}, ${shift.assigneeName}`,
            };
          }),
        };
      }),
    [weekDays, weekShifts, userTimeZone, theme, navigateToShift]
  );

  const flattenedWeekRows = useMemo<ScheduleRowItem[]>(() => {
    if (!isWeekMode) return [];
    const rows: ScheduleRowItem[] = [];
    weekAgendaDays.forEach((day, dayIndex) => {
      rows.push({
        type: 'week_day_header',
        id: `header-${day.key}`,
        dayKey: day.key,
        weekday: day.weekday,
        dayNumber: day.dayNumber,
        label: day.label,
        isToday: day.isToday,
        countLabel: day.countLabel,
        isFirst: dayIndex === 0,
      });

      if (day.items.length > 0) {
        day.items.forEach((item, itemIdx) => {
          rows.push({
            type: 'week_shift_item',
            id: item.key ?? `shift-${day.key}-${itemIdx}`,
            dayKey: day.key,
            itemProps: item,
          });
        });
      } else {
        rows.push({
          type: 'week_empty_day',
          id: `empty-${day.key}`,
          dayKey: day.key,
          emptyText: day.emptyText ?? strings.ui.weekEmptyDay,
        });
      }
    });
    return rows;
  }, [isWeekMode, weekAgendaDays]);

  const scheduleListItems = useMemo<ScheduleRowItem[]>(() => {
    if (isLoadingInitial) return [];
    if (isWeekMode) return flattenedWeekRows;
    if (isUpcomingScope) {
      // Group Upcoming shifts by their exact localized start date so every shift
      // (including swapped and overnight shifts) displays its unambiguous date.
      const todayKey = formatDateKey(todayInTz);
      const byDate = new Map<string, Shift[]>();
      visibleShifts.forEach((shift) => {
        const key = formatDateKeyInTimeZone(shift.startsAt, userTimeZone);
        const list = byDate.get(key) ?? [];
        list.push(shift);
        byDate.set(key, list);
      });

      const rows: ScheduleRowItem[] = [];
      let groupIdx = 0;
      byDate.forEach((dayShifts, dateKey) => {
        const yearStr = dateKey.slice(0, 4);
        const includeYear = Number(yearStr) !== todayInTz.getFullYear();
        const formattedHeader = formatCalendarDateFromKey(dateKey, { includeYear });
        const countLabel = `${dayShifts.length} ${strings.schedule.statShiftLabel(dayShifts.length).toLowerCase()}`;

        rows.push({
          type: 'week_day_header',
          id: `upcoming-header-${dateKey}`,
          dayKey: dateKey,
          weekday: formattedHeader.weekday,
          dayNumber: formattedHeader.dayNumber,
          label: formattedHeader.label,
          isToday: dateKey === todayKey,
          countLabel,
          isFirst: groupIdx === 0,
        });
        dayShifts.forEach((shift) => {
          rows.push({
            type: 'day_shift',
            id: `upcoming-${dateKey}-${shift.id}`,
            shift,
          });
        });
        groupIdx += 1;
      });
      return rows;
    }
    return visibleShifts.map((shift) => ({
      type: 'day_shift',
      id: shift.id,
      shift,
    }));
  }, [isLoadingInitial, isWeekMode, isUpcomingScope, flattenedWeekRows, visibleShifts, todayInTz, userTimeZone]);

  const renderScheduleItem = useCallback(
    ({ item }: { item: ScheduleRowItem }) => {
      switch (item.type) {
        case 'week_day_header':
          return (
            <WeekDayHeader
              weekday={item.weekday}
              dayNumber={item.dayNumber}
              label={item.label}
              isToday={item.isToday}
              countLabel={item.countLabel}
              style={{ marginTop: item.isFirst ? 4 : 14, marginBottom: 8 }}
            />
          );
        case 'week_shift_item':
          return (
            <View style={{ marginBottom: 8 }}>
              <AgendaItem {...item.itemProps} />
            </View>
          );
        case 'week_empty_day':
          return (
            <WeekEmptyDay
              emptyText={item.emptyText}
              style={{ marginBottom: 8 }}
            />
          );
        case 'day_shift': {
          const shift = item.shift;
          const duration = calculateShiftDuration(shift.startsAt, shift.endsAt);
          const status = determineShiftStatus(shift.startsAt, shift.endsAt);
          const isCurrentUser = shift.assigneeUserId === user?.id;

          return (
            <View style={styles.shiftItemWrapper}>
              <ShiftCard
                shiftId={shift.id}
                staffName={shift.assigneeName}
                role={shift.role}
                startTime={shift.startsAt}
                endTime={shift.endsAt}
                durationHours={duration}
                locationOrStation={shift.station || shift.title}
                status={status}
                isCurrentUser={isCurrentUser}
                activeSwapStatus={shift.activeSwapStatus}
                timeZone={userTimeZone}
                viewingDateKey={!isUpcomingScope ? selectedDateKey : undefined}
                isFixture={shift.isFixture}
                onPress={() => navigateToShift(shift)}
              />
            </View>
          );
        }
      }
    },
    [user?.id, userTimeZone, isUpcomingScope, selectedDateKey, navigateToShift]
  );

  const monthDotColors = useMemo(() => {
    const byDate: Record<string, string[]> = {};
    scopedShifts.forEach((shift) => {
      const color = roleBarColor(shift.station || shift.title || shift.assigneeName, theme);
      const startKey = formatDateKeyInTimeZone(shift.startsAt, userTimeZone);
      const keys = [startKey];
      const endKey = formatDateKeyInTimeZone(shift.endsAt, userTimeZone);
      if (endKey !== startKey && isShiftIntersectingDay(shift.startsAt, shift.endsAt, endKey, userTimeZone)) {
        keys.push(endKey);
      }
      keys.forEach((key) => {
        const list = byDate[key] ?? (byDate[key] = []);
        if (!list.includes(color)) list.push(color);
      });
    });
    return byDate;
  }, [scopedShifts, userTimeZone, theme]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? strings.ui.greetingMorning : hour < 18 ? strings.ui.greetingAfternoon : strings.ui.greetingEvening;
  const isToday = isSameCalendarDay(selectedDate, todayInTz);
  const isDevBuild = typeof __DEV__ !== 'undefined' && __DEV__;

  const scopeOptions: Array<{ value: ScheduleFilter; label: string }> = [
    { value: 'all', label: strings.schedule.scopeAll },
    { value: 'mine', label: strings.schedule.scopeMine },
    { value: 'upcoming', label: strings.schedule.scopeUpcoming },
  ];

  const renderHeader = () => (
    <View style={styles.header}>
      <GreetingHeader
        teamName={activeTeam?.teamName || strings.schedule.workspaceFallback}
        greeting={greeting}
        userName={user?.displayName || user?.email || strings.schedule.nameFallback}
        style={styles.flushHeader}
      />

      {isDevBuild ? (
        <Pressable
          onPress={handleTogglePreview}
          accessibilityRole="button"
          accessibilityLabel={strings.schedule.devToggleA11y}
          style={({ pressed }) => [
            styles.devToggle,
            { backgroundColor: isPreviewMode ? theme.semantic.warning.bg : theme.surface.sunken },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text style={[styles.devToggleText, { color: isPreviewMode ? theme.semantic.warning.text : theme.text.secondary }]}>
            {isPreviewMode ? strings.schedule.devToggleLive : strings.schedule.devToggleFixtures}
          </Text>
        </Pressable>
      ) : null}

      {isOffline ? <OfflineBanner lastUpdated={lastUpdatedText} isStaleWarning={isStaleWarning} style={styles.flush} /> : null}

      {!isUpcomingScope ? <SegmentedTabsLink value={viewMode} onChange={setViewMode} /> : null}

      {/* Scope chips: All shifts, My shifts, Upcoming */}
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={strings.schedule.scopeLabel}>
        {scopeOptions.map((option) => {
          const selected = filter === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => setFilter(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={option.label}
              hitSlop={{ top: 6, bottom: 6 }}
              style={({ pressed }) => [
                styles.chip,
                selected
                  ? { backgroundColor: theme.selectedChip.bg, borderColor: theme.selectedChip.bg }
                  : { backgroundColor: pressed ? theme.surface.hover : theme.surface.card, borderColor: theme.border.field },
              ]}
            >
              <Text style={[styles.chipText, { color: selected ? theme.selectedChip.text : theme.text.strong }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {!isUpcomingScope && viewMode === 'day' ? (
        <>
          <DateRibbon
            days={weekDays}
            selectedDate={selectedDate}
            onSelectDate={handleSelectWeekDay}
            onPrevWeek={handlePrevWeek}
            onNextWeek={handleNextWeek}
            onToday={handleToday}
            shiftDateKeys={shiftDateKeys}
          />
          <View style={[styles.summary, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }]}>
            <View style={styles.summaryText}>
              <Text style={[styles.summaryTitle, { color: theme.text.primary }]}>{selectedDayTitle}</Text>
              <Text style={[styles.summarySub, { color: theme.text.muted }]} numberOfLines={1}>
                {isToday ? strings.schedule.today : activeTeam?.teamName || strings.schedule.workspaceFallback}
              </Text>
            </View>
            <View style={styles.summaryStats}>
              <StatTile
                value={visibleShifts.length}
                label={strings.schedule.statShiftLabel(visibleShifts.length)}
                accent="green"
              />
              <StatTile value={strings.schedule.hours(visibleShiftsHours)} label={strings.schedule.statHours} accent="blue" />
            </View>
          </View>
        </>
      ) : null}

      {isWeekMode ? (
        <>
          <PeriodHeader
            title={weekDays[0] && weekDays[6] ? formatWeekRangeLabel(weekDays[0].date, weekDays[6].date) : selectedDayTitle}
            subtitle={activeTeam?.teamName || undefined}
            onPrev={handlePrevWeek}
            onNext={handleNextWeek}
            prevLabel={strings.ui.previousWeek}
            nextLabel={strings.ui.nextWeek}
          />
          <View style={styles.statRow}>
            <StatTile
              size="md"
              value={weekShifts.length}
              label={strings.schedule.statShiftLabel(weekShifts.length)}
              accent="green"
            />
            <StatTile size="md" value={strings.schedule.hours(weekShiftsHours)} label={strings.schedule.statHours} accent="blue" />
            <StatTile
              size="md"
              value={weekMineShiftsCount}
              label={strings.schedule.statMine}
              accent="amber"
            />
          </View>
        </>
      ) : null}

      {!isUpcomingScope && viewMode === 'month' ? (
        <MonthCalendarGrid
          anchorDate={anchorDate}
          cells={monthCells}
          onSelectDate={handleSelectMonthCell}
          onPrevMonth={handlePrevMonth}
          onNextMonth={handleNextMonth}
          onToday={handleToday}
          subtitle={strings.schedule.monthShiftCount(scopedShifts.length)}
          dotColorsByDate={monthDotColors}
        />
      ) : null}

      {isPreviewMode ? (
        <Banner tone="warning" title={strings.schedule.devPreviewTitle} message={strings.schedule.devPreviewBody} style={styles.flush} />
      ) : null}

      {queryErrorMessage && !isOffline ? (
        <Banner
          tone="error"
          title={strings.schedule.refreshFailedTitle}
          message={queryErrorMessage}
          actionLabel={strings.common.retry}
          onAction={() => void activeQuery.refetch()}
          style={styles.flush}
        />
      ) : null}

      {isOwnerOrManager && isConfirmedRestricted ? (
        <Text style={[styles.restrictedHint, { color: theme.text.secondary }]}>{strings.schedule.restrictedHint}</Text>
      ) : null}

      {!isWeekMode && (viewMode !== 'day' || isUpcomingScope) ? (
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderTitle, { color: theme.text.primary }]}>{selectedDayTitle}</Text>
          <Text style={[styles.sectionHeaderMeta, { color: theme.text.muted }]}>
            {strings.schedule.updatedMeta(userTimeZone, lastUpdatedText ?? null)}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const renderEmpty = () => {
    if (isLoadingInitial) {
      return <ListSkeleton count={3} variant="shift" />;
    }
    if (isWeekMode) return null;
    if (queryErrorMessage && visibleShifts.length === 0) {
      return null;
    }
    return (
      <View style={isOwnerOrManager ? styles.emptyContainerWithFab : undefined}>
        <EmptyState
          iconComponent={CalendarOff}
          tone="green"
          title={strings.shifts.noShiftsTitle}
          message={
            isUpcomingScope
              ? strings.shifts.noShiftsUpcoming
              : filter === 'mine'
                ? strings.shifts.noShiftsMine
                : strings.shifts.noShiftsAll
          }
        />
      </View>
    );
  };

  const fabDisabled = isOffline || isWorkspaceRestricted;

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.listFrame}>
        <FlashList
          data={isLoadingInitial ? [] : scheduleListItems}
          keyExtractor={(item) => item.id}
          getItemType={(item) => item.type}
          accessibilityLabel={isWeekMode ? strings.schedule.weekAgendaLabel : undefined}
          extraData={`${user?.id || ''}:${userTimeZone}:${filter}:${viewMode}:${scheduleListItems.length}:${theme.mode}`}
          ListHeaderComponent={renderHeader}
          ListEmptyComponent={renderEmpty}
          contentContainerStyle={{
            ...styles.listContent,
            paddingBottom: tabBarInset + (isOwnerOrManager ? FAB_CLEARANCE : 0),
          }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={theme.brand.bright}
              colors={[theme.brand.bright]}
            />
          }
          renderItem={renderScheduleItem}
        />
      </View>

      {isOwnerOrManager ? (
        <Pressable
          onPress={() => {
            if (fabDisabled) {
              showToast({
                type: 'warning',
                message: isOffline ? strings.banners.offlineMessage : strings.schedule.restrictedHint,
              });
              return;
            }
            navigateToEditShift(null);
          }}
          disabled={fabDisabled}
          accessibilityRole="button"
          accessibilityLabel={strings.schedule.addShiftA11y}
          accessibilityState={{ disabled: fabDisabled }}
          style={({ pressed }) => [
            styles.fab,
            shadows.fab,
            {
              bottom: tabBarInset,
              backgroundColor: pressed ? theme.action.primaryPressed : theme.action.primaryBg,
              shadowColor: theme.shadow.fab,
            },
            fabDisabled && styles.fabDisabled,
          ]}
        >
          <Plus size={20} color={theme.action.primaryText} strokeWidth={2.2} />
          <Text style={[styles.fabText, { color: theme.action.primaryText }]}>{strings.schedule.addShift}</Text>
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
};

const FAB_CLEARANCE = 88;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  listFrame: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContent: {
    paddingHorizontal: layout.screenPadding,
  },
  header: {
    gap: spacing[4],
    marginBottom: spacing[3],
  },
  flushHeader: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  flush: {
    marginBottom: 0,
  },
  devToggle: {
    alignSelf: 'flex-start',
    borderRadius: radii.pill,
    paddingHorizontal: spacing[3],
    paddingVertical: 6,
  },
  devToggleText: {
    ...typography.badge,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    justifyContent: 'center',
  },
  chipText: {
    ...typography.label,
  },
  summary: {
    borderWidth: 1,
    borderRadius: radii.card,
    paddingVertical: spacing[3],
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  summaryText: {
    flex: 1,
    gap: 2,
  },
  summaryTitle: {
    ...typography.cardTitle,
  },
  summarySub: {
    ...typography.meta,
  },
  summaryStats: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  statRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  restrictedHint: {
    ...typography.meta,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing[2],
    flexWrap: 'wrap',
  },
  sectionHeaderTitle: {
    ...typography.cardTitle,
  },
  sectionHeaderMeta: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  emptyContainerWithFab: {
    paddingBottom: FAB_CLEARANCE + spacing[4],
  },
  shiftItemWrapper: {
    marginBottom: 10,
  },
  fab: {
    position: 'absolute',
    right: layout.screenPadding,
    height: 52,
    paddingLeft: spacing[4],
    paddingRight: spacing[5],
    borderRadius: radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  fabDisabled: {
    opacity: 0.55,
  },
  fabText: {
    ...typography.button,
  },
});
