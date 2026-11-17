/**
 * Rota Mobile — ScheduleScreen (Day / Week / Month Calendar & Upcoming Agenda)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 (FR-041 to FR-053) & 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.3 & Section 8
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
import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, Plus } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { CalendarDay, MonthCalendarCell, ScheduleFilter, ScheduleViewMode, Shift } from '../types/schedule';
import {
  calculateShiftDuration,
  determineShiftStatus,
  formatCalendarShortTitle,
  formatDateKey,
  formatLastUpdatedLabel,
  getDayFetchWindow,
  getMondayToSundayWeek,
  getMonthCalendarGrid,
  getMonthFetchWindow,
  getTodayDateInTimeZone,
  getWeekFetchWindow,
  isCacheStaleBeyond24Hours,
  isSameCalendarDayInTimeZone,
} from '../utils/dateUtils';
import { fetchTeamShifts, fetchUpcomingShifts } from '../services/scheduleApi';
import { getDevPreviewShifts } from '../fixtures/scheduleFixtures';
import { DayBar } from '../components/schedule/DayBar';
import { DateRibbon } from '../components/schedule/DateRibbon';
import { MonthCalendarGrid } from '../components/schedule/MonthCalendarGrid';
import { ShiftCard } from '../components/ui/ShiftCard';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { EmptyState } from '../components/ui/EmptyState';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { isManagerOrOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { strings } from '../strings/en';

declare const __DEV__: boolean;

export const ScheduleScreen: React.FC = () => {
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
  } = useSchedule();

  const [lastServerTime, setLastServerTime] = useState<string | null>(null);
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
      setCachedShifts(activeQuery.data.shifts);
      if (activeQuery.data.serverTime) {
        setLastServerTime(activeQuery.data.serverTime);
      } else {
        setLastServerTime(new Date().toISOString());
      }
    }
  }, [isPreviewMode, activeQuery.data, setCachedShifts]);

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
      setCachedShifts(fixtures);
      setIsPreviewMode(true);
    } else {
      setIsPreviewMode(false);
      setCachedShifts([]);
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
        : 'Unable to reach scheduling service.'
      : null;

  const isOwnerOrManager = isManagerOrOwnerRole(activeTeam?.role);
  const isWorkspaceRestricted = isTeamWriteRestricted(activeTeam?.accessState);
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');
  const lastUpdatedText = formatLastUpdatedLabel(lastServerTime, userTimeZone);
  const isStaleWarning = isCacheStaleBeyond24Hours(lastServerTime);

  const selectedDayTitle = isUpcomingScope
    ? 'My Upcoming Shifts (Next 60 Days)'
    : formatCalendarShortTitle(selectedDate);

  const renderHeader = () => (
    <View style={styles.listHeaderInner}>
      {isOffline && (
        <OfflineBanner
          lastUpdated={lastUpdatedText}
          isStaleWarning={isStaleWarning}
          style={styles.bannerSpacing}
        />
      )}

      {/* Scope Filter: All Shifts / My Shifts / Upcoming */}
      <SegmentedControl<ScheduleFilter>
        value={filter}
        onChange={setFilter}
        accessibilityLabel="Filter schedule scope"
        options={[
          { value: 'all', label: 'All Shifts' },
          { value: 'mine', label: 'My Shifts' },
          { value: 'upcoming', label: 'Upcoming' },
        ]}
        style={styles.segmentSpacing}
      />

      {/* Calendar View Mode Selector (hidden when viewing chronological 60-day Upcoming feed) */}
      {!isUpcomingScope && (
        <>
          <SegmentedControl<ScheduleViewMode>
            value={viewMode}
            onChange={setViewMode}
            accessibilityLabel="Calendar view mode"
            options={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
            ]}
            style={styles.segmentSpacing}
          />

          {viewMode === 'day' && (
            <DayBar
              selectedDate={selectedDate}
              todayDate={todayInTz}
              onPrevDay={handlePrevDay}
              onNextDay={handleNextDay}
              onToday={handleToday}
            />
          )}

          {viewMode === 'week' && (
            <DateRibbon
              days={weekDays}
              selectedDate={selectedDate}
              onSelectDate={handleSelectWeekDay}
              onPrevWeek={handlePrevWeek}
              onNextWeek={handleNextWeek}
              onToday={handleToday}
            />
          )}

          {viewMode === 'month' && (
            <MonthCalendarGrid
              anchorDate={anchorDate}
              cells={monthCells}
              onSelectDate={handleSelectMonthCell}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              onToday={handleToday}
            />
          )}
        </>
      )}

      {isPreviewMode && (
        <View
          style={[
            styles.previewWarningBanner,
            {
              backgroundColor: theme.semantic.warning.bg,
              borderColor: theme.semantic.warning.border,
            },
          ]}
        >
          <Text style={[styles.previewWarningTitle, { color: theme.semantic.warning.text }]}>
            DEV PREVIEW MODE
          </Text>
          <Text style={[styles.previewWarningText, { color: theme.text.primary }]}>
            Displaying local test fixtures. Switch to Live API to manage real team shifts.
          </Text>
        </View>
      )}

      {queryErrorMessage && !isOffline && (
        <Card
          style={{
            ...styles.errorCard,
            backgroundColor: theme.semantic.error.bg,
            borderColor: theme.semantic.error.border,
          }}
        >
          <Text style={[styles.errorCardTitle, { color: theme.semantic.error.text }]}>
            Unable to Refresh Schedule
          </Text>
          <Text style={[styles.errorCardText, { color: theme.semantic.error.text }]}>
            {queryErrorMessage}
          </Text>
          <View style={styles.errorActionRow}>
            <Button
              label={strings.common.retry}
              variant="primary"
              size="sm"
              onPress={() => void activeQuery.refetch()}
              isLoading={activeQuery.isFetching}
              accessibilityLabel="Retry fetching shifts"
            />
          </View>
        </Card>
      )}

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionHeaderTitle, { color: theme.text.primary }]}>
          {selectedDayTitle}
        </Text>
        <Text style={[styles.sectionHeaderMeta, { color: theme.text.muted }]}>
          {lastUpdatedText ? `${userTimeZone} · Updated ${lastUpdatedText}` : userTimeZone}
        </Text>
      </View>
    </View>
  );

  const renderEmpty = () => {
    if (isLoadingInitial) {
      return <ListSkeleton count={3} variant="shift" />;
    }

    if (queryErrorMessage && visibleShifts.length === 0) {
      return null;
    }

    return (
      <EmptyState
        icon={<CalendarOff size={24} color={theme.brand.accent} strokeWidth={2} />}
        title={strings.shifts.noShiftsTitle}
        message={
          isUpcomingScope
            ? 'You have no upcoming shifts scheduled over the next 60 days.'
            : filter === 'mine'
              ? strings.shifts.noShiftsMine
              : strings.shifts.noShiftsAll
        }
      />
    );
  };

  const renderFooter = () => {
    if (!isOwnerOrManager) return <View style={styles.footerSpacer} />;

    return (
      <View style={styles.bottomActionContainer}>
        <Button
          label="Add Shift"
          variant="primary"
          size="lg"
          isDisabled={isOffline || isWorkspaceRestricted}
          leftIcon={<Plus size={18} color={theme.action.primaryText} strokeWidth={2} />}
          onPress={() => navigateToEditShift(null)}
          accessibilityLabel="Add new shift"
        />
        {isWorkspaceRestricted && (
          <Text style={[styles.restrictedHint, { color: theme.text.secondary }]}>
            Activate a paid plan in Settings to publish new shifts.
          </Text>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.screenContainer}>
        <ScreenHeader
          title="Team Schedule"
          subtitle={activeTeam?.teamName || 'Workspace'}
          rightAction={
            typeof __DEV__ !== 'undefined' && __DEV__ ? (
              <Pressable
                onPress={handleTogglePreview}
                accessibilityRole="button"
                accessibilityLabel="Toggle Dev Preview Mode"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={({ pressed }) => [
                  styles.devToggleBtn,
                  {
                    backgroundColor: isPreviewMode
                      ? theme.semantic.warning.bg
                      : theme.surface.inset,
                    borderColor: isPreviewMode
                      ? theme.semantic.warning.border
                      : theme.border.subtle,
                  },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text
                  style={[
                    styles.devToggleText,
                    {
                      color: isPreviewMode
                        ? theme.semantic.warning.text
                        : theme.text.secondary,
                    },
                  ]}
                >
                  {isPreviewMode ? '[DEV] Live API' : '[DEV] Fixtures'}
                </Text>
              </Pressable>
            ) : undefined
          }
        />

        <View style={styles.listFrame}>
          <FlashList
            data={isLoadingInitial ? [] : visibleShifts}
            keyExtractor={(item) => item.id}
            extraData={`${user?.id || ''}:${userTimeZone}:${filter}:${viewMode}:${visibleShifts.length}`}
            ListHeaderComponent={renderHeader}
            ListEmptyComponent={renderEmpty}
            ListFooterComponent={renderFooter}
            contentContainerStyle={styles.listContentContainer}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={isManualRefreshing}
                onRefresh={() => void handleRefresh()}
                tintColor={theme.brand.accent}
                colors={[theme.brand.accent]}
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
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  screenContainer: {
    flex: 1,
  },
  listFrame: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContentContainer: {
    padding: spacing[4],
    paddingBottom: spacing[12],
  },
  listHeaderInner: {
    marginBottom: spacing[2],
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  devToggleBtn: {
    paddingHorizontal: spacing[2] + 2,
    paddingVertical: spacing[1] + 2,
    borderRadius: radii.sm,
    borderWidth: 1,
    minHeight: 34,
    justifyContent: 'center',
  },
  devToggleText: {
    ...typography.badge,
  },
  segmentSpacing: {
    marginBottom: spacing[3],
  },
  previewWarningBanner: {
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing[3],
    marginBottom: spacing[3],
  },
  previewWarningTitle: {
    ...typography.badge,
    marginBottom: spacing[1],
  },
  previewWarningText: {
    ...typography.meta,
  },
  errorCard: {
    marginBottom: spacing[3],
  },
  errorCardTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  errorCardText: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  errorActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: spacing[1],
    marginBottom: spacing[2],
    gap: spacing[2],
    flexWrap: 'wrap',
  },
  sectionHeaderTitle: {
    ...typography.headline,
  },
  sectionHeaderMeta: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  shiftItemWrapper: {
    marginBottom: spacing[3],
  },
  bottomActionContainer: {
    marginTop: spacing[4],
    gap: spacing[2],
  },
  restrictedHint: {
    ...typography.meta,
    textAlign: 'center',
  },
  footerSpacer: {
    height: spacing[6],
  },
});
