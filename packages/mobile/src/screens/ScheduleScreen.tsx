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
import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, Plus } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { CalendarDay, MonthCalendarCell, ScheduleFilter, Shift } from '../types/schedule';
import {
  calculateShiftDuration,
  determineShiftStatus,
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
import { WeekAgenda, AgendaDay } from '../components/ui/WeekAgenda';
import { Banner } from '../components/ui/Banner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, layout, shadows, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { roleBarColor } from '../theme/colors';
import { isManagerOrOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { strings } from '../strings/en';

declare const __DEV__: boolean;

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
      return getDayFetchWindow(selectedDate);
    }
    if (viewMode === 'month') {
      return getMonthFetchWindow(anchorDate);
    }
    return getWeekFetchWindow(mondayDate, sundayDate);
  }, [viewMode, selectedDate, anchorDate, mondayDate, sundayDate]);

  const windowKey = `${formatDateKey(fetchWindow.from)}:${formatDateKey(fetchWindow.to)}`;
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
        const err = new Error(res.error?.message || 'Unable to load schedule.');
        (err as Error & { isUnavailable?: boolean }).isUnavailable =
          res.error?.isUnavailable;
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
    if (!isPreviewMode && activeQuery.data) {
      const serverTime = activeQuery.data.serverTime || new Date().toISOString();
      setLastServerTime(serverTime);
      setCachedShifts(activeQuery.data.shifts, { serverTime, source: 'server' });
    }
  }, [isPreviewMode, activeQuery.data, setCachedShifts, setLastServerTime]);

  const handleRefresh = useCallback(async () => {
    if (isPreviewMode || isOffline) return;
    setIsManualRefreshing(true);
    try {
      await activeQuery.refetch();
    } finally {
      setIsManualRefreshing(false);
    }
  }, [isPreviewMode, isOffline, activeQuery]);

  useAppForegroundEffect(
    useCallback(() => {
      if (!isPreviewMode && !isOffline && activeTeam?.teamId) {
        void activeQuery.refetch();
      }
    }, [isPreviewMode, isOffline, activeTeam?.teamId, activeQuery])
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

  const handlePrevDay = () => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() - 1
    );
    setSelectedDate(prev);
    setAnchorDate(prev);
  };

  const handleNextDay = () => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() + 1
    );
    setSelectedDate(next);
    setAnchorDate(next);
  };

  const handlePrevWeek = () => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate() - 7
    );
    setAnchorDate(prev);
    setSelectedDate(prev);
  };

  const handleNextWeek = () => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate() + 7
    );
    setAnchorDate(next);
    setSelectedDate(next);
  };

  const handlePrevMonth = () => {
    hasUserNavigatedDateRef.current = true;
    const prev = new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1);
    setAnchorDate(prev);
    setSelectedDate(prev);
  };

  const handleNextMonth = () => {
    hasUserNavigatedDateRef.current = true;
    const next = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1);
    setAnchorDate(next);
    setSelectedDate(next);
  };

  const handleToday = () => {
    hasUserNavigatedDateRef.current = false;
    const today = getTodayDateInTimeZone(userTimeZone);
    setAnchorDate(today);
    setSelectedDate(today);
  };

  const handleSelectWeekDay = (day: CalendarDay) => {
    hasUserNavigatedDateRef.current = true;
    setSelectedDate(day.date);
    setAnchorDate(day.date);
  };

  const handleSelectMonthCell = (cell: MonthCalendarCell) => {
    hasUserNavigatedDateRef.current = true;
    setSelectedDate(cell.date);
    if (!cell.isCurrentMonth) {
      setAnchorDate(new Date(cell.date.getFullYear(), cell.date.getMonth(), 1));
    }
  };

  const sourceShifts = useMemo(() => {
    if (isPreviewMode) return cachedShifts;
    if (activeQuery.data?.shifts) return activeQuery.data.shifts;
    return cachedShifts;
  }, [isPreviewMode, activeQuery.data, cachedShifts]);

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

    return sourceShifts.filter((shift) => {
      const matchesDay = isSameCalendarDayInTimeZone(
        shift.startsAt,
        selectedDate,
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

  const isOwnerOrManager = isManagerOrOwnerRole(activeTeam?.role);
  const isWorkspaceRestricted = isTeamWriteRestricted(activeTeam?.accessState);
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');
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
    scopedShifts.forEach((shift) => keys.add(formatDateKeyInTimeZone(shift.startsAt, userTimeZone)));
    return keys;
  }, [scopedShifts, userTimeZone]);

  const hoursOf = (list: Shift[]) =>
    list.reduce((total, shift) => {
      const ms = Date.parse(shift.endsAt) - Date.parse(shift.startsAt);
      return total + (Number.isFinite(ms) && ms > 0 ? ms / 3600000 : 0);
    }, 0);

  const weekShifts = useMemo(
    () => scopedShifts.filter((shift) => weekDays.some((day) => isSameCalendarDayInTimeZone(shift.startsAt, day.date, userTimeZone))),
    [scopedShifts, weekDays, userTimeZone]
  );

  const weekAgendaDays: AgendaDay[] = useMemo(
    () =>
      weekDays.map((day) => {
        const dayShifts = weekShifts
          .filter((shift) => isSameCalendarDayInTimeZone(shift.startsAt, day.date, userTimeZone))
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
            const { timeRange } = formatShiftTimes(shift.startsAt, shift.endsAt, userTimeZone);
            const status = determineShiftStatus(shift.startsAt, shift.endsAt);
            const title = shift.station || shift.title || shift.assigneeName;
            return {
              title,
              meta: title === shift.assigneeName ? timeRange : `${timeRange}, ${shift.assigneeName}`,
              barColor: roleBarColor(shift.station || shift.title || shift.assigneeName, theme),
              statusLabel:
                status === 'in_progress'
                  ? strings.shifts.inProgress
                  : status === 'completed'
                  ? strings.shifts.completed
                  : strings.shifts.scheduled,
              statusVariant: status === 'in_progress' ? 'info' : status === 'completed' ? 'neutral' : 'brand',
              onPress: () => navigateToShift(shift),
              accessibilityLabel: `${title}, ${timeRange}, ${shift.assigneeName}`,
            };
          }),
        };
      }),
    [weekDays, weekShifts, userTimeZone, theme, navigateToShift]
  );

  const monthDotColors = useMemo(() => {
    const byDate: Record<string, string[]> = {};
    scopedShifts.forEach((shift) => {
      const key = formatDateKeyInTimeZone(shift.startsAt, userTimeZone);
      const color = roleBarColor(shift.station || shift.title || shift.assigneeName, theme);
      const list = byDate[key] ?? (byDate[key] = []);
      if (!list.includes(color)) list.push(color);
    });
    return byDate;
  }, [scopedShifts, userTimeZone, theme]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? strings.ui.greetingMorning : hour < 18 ? strings.ui.greetingAfternoon : strings.ui.greetingEvening;
  const isToday = isSameCalendarDay(selectedDate, todayInTz);
  const isWeekMode = viewMode === 'week' && !isUpcomingScope;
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
              hitSlop={{ top: 7, bottom: 7 }}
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
              <StatTile value={visibleShifts.length} label={strings.schedule.statShifts} accent="green" />
              <StatTile value={strings.schedule.hours(hoursOf(visibleShifts))} label={strings.schedule.statHours} accent="blue" />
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
            <StatTile size="md" value={weekShifts.length} label={strings.schedule.statShifts} accent="green" />
            <StatTile size="md" value={strings.schedule.hours(hoursOf(weekShifts))} label={strings.schedule.statHours} accent="blue" />
            <StatTile
              size="md"
              value={weekShifts.filter((shift) => shift.assigneeUserId === user?.id).length}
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

      {isOwnerOrManager && isWorkspaceRestricted ? (
        <Text style={[styles.restrictedHint, { color: theme.text.secondary }]}>{strings.schedule.restrictedHint}</Text>
      ) : null}

      {isWeekMode ? (
        <WeekAgenda days={weekAgendaDays} accessibilityLabel={strings.schedule.weekAgendaLabel} />
      ) : viewMode !== 'day' || isUpcomingScope ? (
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
    if (isWeekMode) return null;
    if (isLoadingInitial) {
      return <ListSkeleton count={3} variant="shift" />;
    }
    if (queryErrorMessage && visibleShifts.length === 0) {
      return null;
    }
    return (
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
          data={isLoadingInitial || isWeekMode ? [] : visibleShifts}
          keyExtractor={(item) => item.id}
          extraData={`${user?.id || ''}:${userTimeZone}:${filter}:${viewMode}:${visibleShifts.length}:${theme.mode}`}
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
          renderItem={({ item: shift }) => {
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
                  isFixture={shift.isFixture}
                  onPress={() => navigateToShift(shift)}
                />
              </View>
            );
          }}
        />
      </View>

      {isOwnerOrManager ? (
        <Pressable
          onPress={() => navigateToEditShift(null)}
          disabled={fabDisabled}
          accessibilityRole="button"
          accessibilityLabel={strings.schedule.addShiftA11y}
          accessibilityState={{ disabled: fabDisabled }}
          style={({ pressed }) => [
            styles.fab,
            shadows.fab,
            {
              bottom: tabBarInset - spacing[4],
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

const FAB_CLEARANCE = 72;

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
    minHeight: 34,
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
