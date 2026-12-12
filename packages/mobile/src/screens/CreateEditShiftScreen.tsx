/**
 * Rota Mobile, Create / Edit Shift Screen (redesign: design-reference CreateEditShift)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 (FR-041 to FR-048) & Section 10.1
 *
 * Close button, title with the "Owner or manager" tag, then: shift title, date (opens an inline
 * month calendar), start and end times (typed HH:mm, with 30-minute steppers), the original time
 * presets, the live total, assignee radio list, notes, and the primary action. Validation, overnight handling, create and update calls,
 * stale-version reload and overlap errors are unchanged.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, BackHandler } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Calendar, Lock, RefreshCw, ShieldAlert } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { useAppStore } from '../state/appStore';
import { queryKeys } from '../state/queryClient';
import { fetchTeamMembers, TeamMemberSummary } from '../services/onboardingApi';
import { createShift, fetchShiftDetail, updateShift } from '../services/scheduleApi';
import {
  buildIsoRangeFromDateAndTimes,
  calculateShiftDuration,
  extractDateAndTimeInTimeZone,
  formatDateKey,
  formatDateKeyInTimeZone,
  getMonthCalendarGrid,
  getTodayDateInTimeZone,
  isSameCalendarDayInTimeZone,
} from '../utils/dateUtils';
import { formatRoleLabel, isManagerOrOwnerRole, isOwnerRole } from '../utils/roles';
import { MAX_SHIFT_NOTES_LENGTH, MAX_SHIFT_TITLE_LENGTH } from '../utils/validation';
import { isAuthorizationTeardownError } from '../utils/authorizationErrors';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Avatar } from '../components/ui/Avatar';
import { Banner } from '../components/ui/Banner';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { ListGroup } from '../components/ui/ListGroup';
import { RadioRow } from '../components/ui/RadioCard';
import { SelectField } from '../components/ui/SelectField';
import { TimeStepper } from '../components/ui/TimeStepper';
import { MonthCalendarGrid } from '../components/schedule/MonthCalendarGrid';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';

const STEP_MINUTES = 30;

/** The original screen's quick presets (the night preset ends the next day). */
const TIME_PRESETS: Array<{ id: string; start: string; end: string }> = [
  { id: 'morning', start: '09:00', end: '17:00' },
  { id: 'afternoon', start: '12:00', end: '20:00' },
  { id: 'night', start: '22:00', end: '06:00' },
];

/** Moves a 24-hour "HH:mm" value by whole minutes, wrapping around midnight. */
function stepClockTime(value: string, deltaMinutes: number): string {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  const base = match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
  const next = (((base + deltaMinutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' to a local Date, or null. */
function parseDateKey(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export const CreateEditShiftScreen: React.FC = () => {
  const {
    activeTeam,
    user,
    userTimeZone,
    selectedShift,
    goBack,
    canGoBack,
    navigateToSchedule,
    navigateTo,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { selectedDate } = useSchedule();
  let navigation: any = null;
  try {
    navigation = useNavigation();
  } catch {
    navigation = null;
  }
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const isEditMode = Boolean(selectedShift);
  // BUG-036 & P1-6: single authoritative teamDetails query drives both role & write gate.
  const {
    isRestricted: isWorkspaceRestricted,
    isConfirmedRestricted,
    isVerificationError,
    retryVerification,
    effectiveRole,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const canManageShifts = isManagerOrOwnerRole(effectiveRole);
  const hasAuthorizationFailure = isAuthorizationTeardownError(teamDetailsQuery.error);

  const initialStart = useMemo(() => {
    if (selectedShift) {
      return extractDateAndTimeInTimeZone(selectedShift.startsAt, userTimeZone);
    }
    return {
      date: formatDateKey(selectedDate),
      time: '09:00',
    };
  }, [selectedShift, selectedDate, userTimeZone]);

  const initialEnd = useMemo(() => {
    if (selectedShift) {
      return extractDateAndTimeInTimeZone(selectedShift.endsAt, userTimeZone);
    }
    return { date: initialStart.date, time: '17:00' };
  }, [selectedShift, initialStart.date, userTimeZone]);

  const initialIsNextDay = useMemo(() => {
    if (!selectedShift) return false;
    return formatDateKeyInTimeZone(selectedShift.startsAt, userTimeZone) !== formatDateKeyInTimeZone(selectedShift.endsAt, userTimeZone);
  }, [selectedShift, userTimeZone]);

  const [assigneeUserId, setAssigneeUserId] = useState<string>(
    selectedShift?.assigneeUserId || user?.id || ''
  );
  const [dateStr, setDateStr] = useState<string>(initialStart.date);
  const [startTimeStr, setStartTimeStr] = useState<string>(initialStart.time);
  const [endTimeStr, setEndTimeStr] = useState<string>(initialEnd.time);
  const [isExplicitNextDay, setIsExplicitNextDay] = useState<boolean>(initialIsNextDay);
  const [title, setTitle] = useState<string>(selectedShift?.title || '');
  const [notes, setNotes] = useState<string>(selectedShift?.notes || '');
  const [currentVersion, setCurrentVersion] = useState<number>(
    selectedShift?.version ?? 1
  );

  const [serverError, setServerError] = useState<string>('');
  const [serverErrorCode, setServerErrorCode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isReloadingLatest, setIsReloadingLatest] = useState<boolean>(false);
  const [showDiscardModal, setShowDiscardModal] = useState<boolean>(false);
  const { scrollViewRef, registerFieldOffset, scrollToError } = useFormScrollToError();

  // Clear stale submission errors as soon as the user adjusts shift inputs.
  useEffect(() => {
    if (serverError) {
      setServerError('');
      setServerErrorCode(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStr, startTimeStr, endTimeStr, isExplicitNextDay, assigneeUserId, title, notes]);

  const membersQuery = useQuery({
    queryKey: ['teamMembers', activeTeam?.teamId],
    queryFn: async () => {
      if (!activeTeam?.teamId) return [] as TeamMemberSummary[];
      const res = await fetchTeamMembers(activeTeam.teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.shiftEditor.errors.membersLoadFailed);
      }
      return res.data;
    },
    enabled: Boolean(activeTeam?.teamId && canManageShifts),
  });

  useEffect(() => {
    const members = membersQuery.data;
    if (!members || members.length === 0) return;
    const stillValid = members.some((m) => m.userId === assigneeUserId);
    if (!stillValid) {
      setAssigneeUserId(members[0].userId);
    }
  }, [membersQuery.data, assigneeUserId]);

  const computedIsoRange = useMemo(() => {
    return buildIsoRangeFromDateAndTimes(dateStr, startTimeStr, endTimeStr, {
      timeZone: userTimeZone,
      isNextDay: isExplicitNextDay,
    });
  }, [dateStr, startTimeStr, endTimeStr, userTimeZone, isExplicitNextDay]);

  const timeValidationError = useMemo(() => {
    if (!computedIsoRange) {
      return strings.shiftEditor.errors.invalidDateTime;
    }
    const startMs = Date.parse(computedIsoRange.startsAtIso);
    const endMs = Date.parse(computedIsoRange.endsAtIso);
    if (endMs === startMs) {
      return strings.shiftEditor.errors.identicalTimes;
    }
    if (endMs < startMs) {
      return strings.shiftEditor.errors.endBeforeStart;
    }
    if (endMs - startMs > 24 * 60 * 60 * 1000) {
      return strings.shiftEditor.errors.tooLong;
    }
    if (!isEditMode && startMs < Date.now() - 60_000) {
      return strings.shiftEditor.errors.inPast;
    }
    return '';
  }, [computedIsoRange, isEditMode]);

  const titleError =
    title.trim().length > MAX_SHIFT_TITLE_LENGTH
      ? strings.shiftEditor.errors.titleTooLong(MAX_SHIFT_TITLE_LENGTH)
      : '';

  const notesError =
    notes.trim().length > MAX_SHIFT_NOTES_LENGTH
      ? strings.shiftEditor.errors.notesTooLong(MAX_SHIFT_NOTES_LENGTH)
      : '';

  const previewDuration = useMemo(() => {
    if (!computedIsoRange || timeValidationError) return null;
    return calculateShiftDuration(
      computedIsoRange.startsAtIso,
      computedIsoRange.endsAtIso
    );
  }, [computedIsoRange, timeValidationError]);

  const handleBack = () => {
    if (canGoBack) {
      goBack();
    } else {
      navigateToSchedule();
    }
  };

  const isDirty = useMemo(() => {
    return (
      title !== (selectedShift?.title ?? '') ||
      notes !== (selectedShift?.notes ?? '') ||
      assigneeUserId !== (selectedShift?.assigneeUserId ?? user?.id ?? '') ||
      dateStr !== initialStart.date ||
      startTimeStr !== initialStart.time ||
      endTimeStr !== initialEnd.time ||
      isExplicitNextDay !== initialIsNextDay
    );
  }, [
    title,
    notes,
    assigneeUserId,
    dateStr,
    startTimeStr,
    endTimeStr,
    isExplicitNextDay,
    selectedShift,
    user?.id,
    initialStart,
    initialEnd,
    initialIsNextDay,
  ]);

  const [bypassPreventRemove, setBypassPreventRemove] = useState<boolean>(false);
  const bypassRef = useRef<boolean>(false);
  const pendingActionRef = useRef<any>(null);
  // React state is asynchronous; refs synchronously fence repeated back/remove events.
  const discardPromptOpenRef = useRef<boolean>(false);
  const discardHandledRef = useRef<boolean>(false);
  const mountedTeamIdRef = useRef<string | null>(activeTeam?.teamId ?? null);

  // Mandatory sign-out, session expiry, membership revocation and authorization
  // teardown must proceed immediately. Ordinary in-app navigation resets do NOT
  // silently discard unsaved changes.
  const isAuthTornDown =
    !user ||
    !activeTeam ||
    activeTeam.teamId !== mountedTeamIdRef.current ||
    !canManageShifts ||
    hasAuthorizationFailure ||
    Boolean(selectedShift?.teamId && selectedShift.teamId !== activeTeam.teamId);
  const shouldPreventRemove =
    isDirty && !isSubmitting && !bypassPreventRemove && !bypassRef.current && !isAuthTornDown;

  usePreventRemove(
    shouldPreventRemove,
    useCallback(({ data }: { data: { action: any } }) => {
      if (discardPromptOpenRef.current || discardHandledRef.current) return;
      discardPromptOpenRef.current = true;
      pendingActionRef.current = data.action;
      setShowDiscardModal(true);
    }, [])
  );

  useEffect(() => {
    if (!shouldPreventRemove) return;

    const onBackPress = () => {
      if (!discardPromptOpenRef.current && !discardHandledRef.current) {
        discardPromptOpenRef.current = true;
        setShowDiscardModal(true);
      }
      return true;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [shouldPreventRemove]);

  const handleConfirmDiscard = () => {
    if (discardHandledRef.current) return;
    discardHandledRef.current = true;
    discardPromptOpenRef.current = false;
    setShowDiscardModal(false);
    bypassRef.current = true;
    setBypassPreventRemove(true);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    if (action && navigation?.dispatch) {
      navigation.dispatch(action);
    } else {
      handleBack();
    }
  };

  const handleCancelDiscard = () => {
    discardPromptOpenRef.current = false;
    discardHandledRef.current = false;
    setShowDiscardModal(false);
    pendingActionRef.current = null;
  };

  const handleRequestClose = () => {
    if (discardPromptOpenRef.current || discardHandledRef.current) return;
    if (shouldPreventRemove) {
      discardPromptOpenRef.current = true;
      setShowDiscardModal(true);
    } else {
      handleBack();
    }
  };

  const handleReloadLatestShift = async () => {
    if (!activeTeam?.teamId || !selectedShift?.id) return;
    setIsReloadingLatest(true);
    try {
      const res = await fetchShiftDetail(activeTeam.teamId, selectedShift.id);

      if (res.success && res.data) {
        const fresh = res.data;
        const freshStart = extractDateAndTimeInTimeZone(fresh.startsAt, userTimeZone);
        const freshEnd = extractDateAndTimeInTimeZone(fresh.endsAt, userTimeZone);
        setAssigneeUserId(fresh.assigneeUserId);
        setDateStr(freshStart.date);
        setStartTimeStr(freshStart.time);
        setEndTimeStr(freshEnd.time);
        const isFreshOvernight = formatDateKeyInTimeZone(fresh.startsAt, userTimeZone) !== formatDateKeyInTimeZone(fresh.endsAt, userTimeZone);
        setIsExplicitNextDay(isFreshOvernight);
        setTitle(fresh.title || '');
        setNotes(fresh.notes || '');
        setCurrentVersion(fresh.version);
        setServerError('');
        setServerErrorCode(null);
        showToast({ type: 'info', message: strings.shiftEditor.reloadedToast });
      } else {
        setServerError(res.error?.message || strings.shiftEditor.errors.reloadFailed);
      }
    } catch (err) {
      setServerError(
        err instanceof Error && err.message ? err.message : strings.shiftEditor.errors.reloadFailed
      );
    } finally {
      setIsReloadingLatest(false);
    }
  };

  const canSubmit =
    Boolean(activeTeam?.teamId) &&
    Boolean(assigneeUserId) &&
    Boolean(computedIsoRange) &&
    !timeValidationError &&
    !titleError &&
    !notesError &&
    !isOffline &&
    !isWorkspaceRestricted &&
    !isSubmitting;

  const handleSave = async () => {
    if (!canSubmit || !activeTeam?.teamId || !computedIsoRange) return;

    setIsSubmitting(true);
    setServerError('');
    setServerErrorCode(null);

    const trimmedTitle = title.trim();
    const trimmedNotes = notes.trim();

    try {
      if (isEditMode && selectedShift) {
        const res = await updateShift(activeTeam.teamId, selectedShift.id, {
          version: currentVersion,
          assigneeUserId,
          startsAt: computedIsoRange.startsAtIso,
          endsAt: computedIsoRange.endsAtIso,
          title: trimmedTitle.length > 0 ? trimmedTitle : null,
          notes: trimmedNotes.length > 0 ? trimmedNotes : null,
        });

        if (!res.success || !res.data) {
          if (res.error?.code === 'FORBIDDEN') {
            void refreshUserProfileAndTeams();
          }
          const msg = res.error?.message || strings.shiftEditor.errors.updateFailed;
          setServerErrorCode(res.error?.code ?? null);
          setServerError(msg);
          scrollToError({ message: msg });
          return;
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['shifts', activeTeam.teamId] }),
          queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.shiftDetail(activeTeam.teamId, selectedShift.id),
          }),
          queryClient.invalidateQueries({ queryKey: queryKeys.swapsAll(activeTeam.teamId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.activity(activeTeam.teamId) }),
        ]);

        bypassRef.current = true;
        setBypassPreventRemove(true);
        showToast({ type: 'success', message: strings.shiftEditor.updatedToast });
        handleBack();
        return;
      }

      const res = await createShift(activeTeam.teamId, {
        assigneeUserId,
        startsAt: computedIsoRange.startsAtIso,
        endsAt: computedIsoRange.endsAtIso,
        ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
        ...(trimmedNotes.length > 0 ? { notes: trimmedNotes } : {}),
      });

      if (!res.success || !res.data) {
        if (res.error?.code === 'FORBIDDEN') {
          void refreshUserProfileAndTeams();
        }
        const msg = res.error?.message || strings.shiftEditor.errors.createFailed;
        setServerErrorCode(res.error?.code ?? null);
        setServerError(msg);
        scrollToError({ message: msg });
        return;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['shifts', activeTeam.teamId] }),
        queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activity(activeTeam.teamId) }),
      ]);

      bypassRef.current = true;
      setBypassPreventRemove(true);
      showToast({ type: 'success', message: strings.shiftEditor.createdToast });
      handleBack();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : isEditMode
            ? strings.shiftEditor.errors.updateFailed
            : strings.shiftEditor.errors.createFailed;
      setServerError(msg);
      scrollToError({ message: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedDateObj = parseDateKey(dateStr);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarAnchor, setCalendarAnchor] = useState<Date>(() => {
    const d = parseDateKey(initialStart.date) ?? new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const calendarCells = useMemo(
    () => getMonthCalendarGrid(calendarAnchor, selectedDateObj ?? new Date(), [], undefined, userTimeZone),
    [calendarAnchor, selectedDateObj?.getTime(), userTimeZone]
  );
  const dateLabel = selectedDateObj
    ? new Date(
      Date.UTC(
        selectedDateObj.getFullYear(),
        selectedDateObj.getMonth(),
        selectedDateObj.getDate(),
        12,
        0,
        0
      )
    ).toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
    : dateStr;

  if (!canManageShifts) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={isEditMode ? strings.shiftEditor.editTitle : strings.shiftEditor.createTitle}
          onBack={handleBack}
        />
        <View style={styles.guardContainer}>
          <EmptyState
            iconComponent={ShieldAlert}
            tone="red"
            variant="plain"
            title={strings.notFound.titleForbidden}
            message={strings.shiftEditor.errors.forbidden}
            actionLabel={strings.shiftEditor.backToSchedule}
            actionVariant="primary"
            onAction={handleBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (isConfirmedRestricted) {
    const isOwner = isOwnerRole(activeTeam?.role);
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={isEditMode ? strings.shiftEditor.editTitle : strings.shiftEditor.createTitle}
          onBack={handleBack}
          backLabel={strings.shiftEditor.backToSchedule.toLowerCase()}
        />
        <View style={styles.guardContainer}>
          <EmptyState
            iconComponent={Lock}
            tone="amber"
            variant="plain"
            title={strings.billing.restrictedTitle}
            message={isOwner ? strings.schedule.restrictedHint : strings.billing.restrictedDesc}
            actionLabel={isOwner ? strings.billing.viewPlansAction : strings.shiftEditor.backToSchedule}
            actionVariant="primary"
            onAction={isOwner ? () => navigateTo('billing') : handleBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isIntentional24h =
    computedIsoRange &&
    !timeValidationError &&
    previewDuration &&
    Date.parse(computedIsoRange.endsAtIso) - Date.parse(computedIsoRange.startsAtIso) === 24 * 60 * 60 * 1000;

  const durationText = timeValidationError
    ? timeValidationError
    : previewDuration
      ? isIntentional24h
        ? strings.shiftEditor.intentional24hNotice(previewDuration)
        : computedIsoRange?.isOvernight
          ? strings.shiftEditor.totalOvernight(previewDuration)
          : strings.shiftEditor.total(previewDuration)
      : '';
  const endHasError =
    timeValidationError === strings.shiftEditor.errors.endBeforeStart ||
    timeValidationError === strings.shiftEditor.errors.identicalTimes;

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView style={styles.flexOne} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScreenHeader
          title={isEditMode ? strings.shiftEditor.editTitle : strings.shiftEditor.createTitle}
          subtitle={strings.shiftEditor.timesIn(userTimeZone)}
          onBack={handleRequestClose}
          backIcon="close"
          backAccessibilityLabel={strings.shiftEditor.closeA11y}
          rightAction={<StatusBadge label={strings.shiftEditor.roleTag} variant="brand" />}
        />

        <ScrollView
          ref={scrollViewRef}
          style={styles.flexOne}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {isOffline ? <OfflineBanner /> : null}

          {isConfirmedRestricted ? (
            <ErrorBanner message={strings.shiftEditor.errors.restricted} />
          ) : isVerificationError && !isOffline ? (
            <Banner
              tone="warning"
              title={strings.banners.verificationErrorTitle}
              message={strings.banners.verificationErrorMessage}
              actionLabel={strings.banners.verificationErrorAction}
              onAction={() => void retryVerification()}
            />
          ) : null}

          {serverError ? (
            <Banner
              tone="error"
              icon={serverErrorCode === 'SHIFT_OVERLAP' ? AlertTriangle : undefined}
              title={
                serverErrorCode === 'SHIFT_OVERLAP'
                  ? strings.shiftEditor.errors.overlapTitle
                  : serverErrorCode === 'STALE_VERSION'
                    ? strings.shiftEditor.errors.staleTitle
                    : strings.shiftEditor.errors.saveFailedTitle
              }
              message={
                serverErrorCode === 'SHIFT_OVERLAP'
                  ? (serverError || strings.shiftEditor.errors.overlapMessage)
                  : serverError
              }
            />
          ) : null}
          {serverErrorCode === 'STALE_VERSION' && isEditMode ? (
            <Button
              label={strings.shiftEditor.reloadLatest}
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw size={15} color={theme.action.outlineText} strokeWidth={2} />}
              onPress={handleReloadLatestShift}
              isLoading={isReloadingLatest}
              accessibilityLabel={strings.shiftEditor.reloadLatestA11y}
              style={styles.reloadButton}
            />
          ) : null}

          <TextField
            label={strings.shiftEditor.titleLabel}
            labelAccessory={
              <Text style={[styles.counter, { color: theme.text.muted }]}>
                {strings.shiftEditor.counter(title.trim().length, MAX_SHIFT_TITLE_LENGTH)}
              </Text>
            }
            value={title}
            onChangeText={setTitle}
            placeholder={strings.shiftEditor.titlePlaceholder}
            errorText={titleError || undefined}
            maxLength={MAX_SHIFT_TITLE_LENGTH + 10}
            accessibilityLabel={strings.shiftEditor.titleLabel}
          />

          <View style={styles.dateBlock}>
            <SelectField
              label={strings.shiftEditor.dateLabel}
              value={dateLabel}
              icon={Calendar}
              isExpanded={isCalendarOpen}
              onPress={() => setIsCalendarOpen((open) => !open)}
              accessibilityHint={strings.shiftEditor.dateHint}
            />
            {isCalendarOpen ? (
              <MonthCalendarGrid
                anchorDate={calendarAnchor}
                cells={calendarCells}
                onSelectDate={(cell) => {
                  setDateStr(cell.dateString);
                  setIsCalendarOpen(false);
                }}
                onPrevMonth={() =>
                  setCalendarAnchor((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                }
                onNextMonth={() =>
                  setCalendarAnchor((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                }
                onToday={() => {
                  const today = getTodayDateInTimeZone(userTimeZone);
                  setCalendarAnchor(new Date(today.getFullYear(), today.getMonth(), 1));
                  setDateStr(formatDateKey(today));
                  setIsCalendarOpen(false);
                }}
              />
            ) : null}
          </View>

          <View
            style={styles.timeBlock}
            onLayout={(e) => registerFieldOffset('time', e.nativeEvent.layout.y)}
          >
            <View style={styles.timeRow}>
              <TimeStepper
                size="field"
                label={strings.shiftEditor.startsLabel}
                groupLabel={strings.shiftEditor.startGroup}
                value={startTimeStr}
                onChangeText={setStartTimeStr}
                typedHint={strings.shiftEditor.timeTypeHint}
                onEarlier={() => setStartTimeStr((v) => stepClockTime(v, -STEP_MINUTES))}
                onLater={() => setStartTimeStr((v) => stepClockTime(v, STEP_MINUTES))}
                earlierLabel={strings.shiftEditor.startEarlier}
                laterLabel={strings.shiftEditor.startLater}
              />
              <TimeStepper
                size="field"
                label={strings.shiftEditor.endsLabel}
                groupLabel={strings.shiftEditor.endGroup}
                value={endTimeStr}
                onChangeText={setEndTimeStr}
                typedHint={strings.shiftEditor.timeTypeHint}
                onEarlier={() => setEndTimeStr((v) => stepClockTime(v, -STEP_MINUTES))}
                onLater={() => setEndTimeStr((v) => stepClockTime(v, STEP_MINUTES))}
                earlierLabel={strings.shiftEditor.endEarlier}
                laterLabel={strings.shiftEditor.endLater}
                hasError={endHasError}
              />
            </View>
            <View style={styles.chipRow} accessibilityLabel={strings.shiftEditor.presetsA11y}>
              {TIME_PRESETS.map((preset) => {
                const label = strings.shiftEditor.presetLabel(preset.start, preset.end);
                return (
                  <Button
                    key={preset.id}
                    label={label}
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      setStartTimeStr(preset.start);
                      setEndTimeStr(preset.end);
                      setIsExplicitNextDay(preset.id === 'night');
                    }}
                    accessibilityLabel={strings.shiftEditor.presetA11y(label)}
                  />
                );
              })}
              <Button
                label={
                  isExplicitNextDay
                    ? `${strings.shiftEditor.endsNextDayLabel} \u2713`
                    : strings.shiftEditor.endsNextDayLabel
                }
                variant={isExplicitNextDay ? 'primary' : 'outline'}
                size="sm"
                onPress={() => setIsExplicitNextDay((prev) => !prev)}
                accessibilityLabel={strings.shiftEditor.endsNextDayLabel}
              />
            </View>
            {durationText ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  styles.durationText,
                  { color: timeValidationError ? theme.semantic.error.text : theme.text.secondary },
                ]}
              >
                {durationText}
              </Text>
            ) : null}
          </View>

          <View style={styles.assignBlock}>
            <Text style={[styles.fieldLabel, { color: theme.text.strong }]}>{strings.shiftEditor.assignLabel}</Text>
            {membersQuery.isLoading ? (
              <ListSkeleton count={2} variant="member" />
            ) : membersQuery.error ? (
              <View style={styles.memberErrorBox}>
                <ErrorBanner
                  message={
                    membersQuery.error instanceof Error
                      ? membersQuery.error.message
                      : strings.shiftEditor.errors.membersFetchFailed
                  }
                />
                <Button
                  label={strings.common.retry}
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    void membersQuery.refetch();
                  }}
                  accessibilityLabel={strings.shiftEditor.errors.retryMembersA11y}
                  style={styles.reloadButton}
                />
              </View>
            ) : (
              <ListGroup accessibilityRole="radiogroup" accessibilityLabel={strings.shiftEditor.assignA11y}>
                {(membersQuery.data ?? []).map((member) => (
                  <RadioRow
                    key={member.userId}
                    title={member.displayName}
                    subtitle={formatRoleLabel(member.role)}
                    leading={<Avatar name={member.displayName} size="lg" />}
                    selected={member.userId === assigneeUserId}
                    onPress={() => setAssigneeUserId(member.userId)}
                  />
                ))}
              </ListGroup>
            )}
          </View>

          <TextField
            label={strings.shiftEditor.notesLabel}
            labelAccessory={
              <Text style={[styles.counter, { color: theme.text.muted }]}>
                {strings.shiftEditor.counter(notes.trim().length, MAX_SHIFT_NOTES_LENGTH)}
              </Text>
            }
            value={notes}
            onChangeText={setNotes}
            placeholder={strings.shiftEditor.notesPlaceholder}
            errorText={notesError || undefined}
            multiline
            numberOfLines={3}
            maxLength={MAX_SHIFT_NOTES_LENGTH + 20}
            accessibilityLabel={strings.shiftEditor.notesLabel}
          />

          <Button
            label={isEditMode ? strings.shiftEditor.saveAction : strings.shiftEditor.createAction}
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            isDisabled={!canSubmit}
            onPress={handleSave}
            accessibilityLabel={isEditMode ? strings.shiftEditor.saveA11y : strings.shiftEditor.createA11y}
            style={styles.submit}
          />
        </ScrollView>
      </KeyboardAvoidingView>
      <ConfirmModal
        visible={showDiscardModal}
        title={strings.shiftEditor.unsavedChangesTitle}
        message={strings.shiftEditor.unsavedChangesMessage}
        confirmLabel={strings.shiftEditor.discardAction}
        cancelLabel={strings.shiftEditor.keepEditingAction}
        variant="destructive"
        onConfirm={handleConfirmDiscard}
        onCancel={handleCancelDiscard}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  guardContainer: {
    flex: 1,
    padding: layout.screenPadding,
    justifyContent: 'center',
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[10],
    gap: 18,
  },
  reloadButton: {
    alignSelf: 'flex-start',
  },
  counter: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  dateBlock: {
    gap: spacing[3],
  },
  timeBlock: {
    gap: spacing[2],
  },
  timeRow: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  durationText: {
    ...typography.bodySm,
    fontVariant: ['tabular-nums'],
  },
  assignBlock: {
    gap: spacing[2],
  },
  fieldLabel: {
    ...typography.label,
  },
  memberErrorBox: {
    gap: spacing[2],
  },
  submit: {
    marginTop: spacing[2],
  },
});
