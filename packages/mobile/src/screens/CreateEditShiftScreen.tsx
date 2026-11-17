/**
 * Rota Mobile — Create / Edit Shift Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 (FR-041 to FR-048) & Section 10.1
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.3 & Section 8
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Moon, ShieldAlert, RefreshCw } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { fetchTeamMembers, TeamMemberSummary } from '../services/onboardingApi';
import { createShift, fetchShiftDetail, updateShift } from '../services/scheduleApi';
import {
  buildIsoRangeFromDateAndTimes,
  calculateShiftDuration,
  extractDateAndTimeInTimeZone,
  formatDateKey,
  formatDateKeyInTimeZone,
} from '../utils/dateUtils';
import { isManagerOrOwnerRole, isTeamWriteRestricted } from '../utils/roles';
import { MAX_SHIFT_NOTES_LENGTH, MAX_SHIFT_TITLE_LENGTH } from '../utils/validation';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Avatar } from '../components/ui/Avatar';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';

interface ShiftTimePreset {
  id: string;
  label: string;
  start: string;
  end: string;
  overnight?: boolean;
}

const TIME_PRESETS: ShiftTimePreset[] = [
  { id: 'morning', label: '09:00 – 17:00', start: '09:00', end: '17:00' },
  { id: 'afternoon', label: '12:00 – 20:00', start: '12:00', end: '20:00' },
  { id: 'night', label: '22:00 – 06:00', start: '22:00', end: '06:00', overnight: true },
];

function shiftCalendarDateByDays(dateStr: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return formatDateKey(new Date());
  const next = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]) + deltaDays
  );
  return formatDateKey(next);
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
  } = useAuth();
  const { selectedDate } = useSchedule();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const isEditMode = Boolean(selectedShift);
  const canManageShifts = isManagerOrOwnerRole(activeTeam?.role);
  const isWorkspaceRestricted = isTeamWriteRestricted(activeTeam?.accessState);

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
  }, [selectedShift, initialStart.date]);

  const [assigneeUserId, setAssigneeUserId] = useState<string>(
    selectedShift?.assigneeUserId || user?.id || ''
  );
  const [dateStr, setDateStr] = useState<string>(initialStart.date);
  const [startTimeStr, setStartTimeStr] = useState<string>(initialStart.time);
  const [endTimeStr, setEndTimeStr] = useState<string>(initialEnd.time);
  const [title, setTitle] = useState<string>(selectedShift?.title || '');
  const [notes, setNotes] = useState<string>(selectedShift?.notes || '');
  const [currentVersion, setCurrentVersion] = useState<number>(
    selectedShift?.version ?? 1
  );

  const [serverError, setServerError] = useState<string>('');
  const [serverErrorCode, setServerErrorCode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isReloadingLatest, setIsReloadingLatest] = useState<boolean>(false);

  const membersQuery = useQuery({
    queryKey: ['teamMembers', activeTeam?.teamId],
    queryFn: async () => {
      if (!activeTeam?.teamId) return [] as TeamMemberSummary[];
      const res = await fetchTeamMembers(activeTeam.teamId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to load team members');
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
    });
  }, [dateStr, startTimeStr, endTimeStr, userTimeZone]);

  const timeValidationError = useMemo(() => {
    if (!computedIsoRange) {
      return 'Enter valid YYYY-MM-DD date and HH:mm 24-hour times.';
    }
    const startMs = Date.parse(computedIsoRange.startsAtIso);
    const endMs = Date.parse(computedIsoRange.endsAtIso);
    if (endMs <= startMs) {
      return 'End time must be after start time.';
    }
    if (endMs - startMs > 24 * 60 * 60 * 1000) {
      return 'Shift duration cannot exceed 24 hours.';
    }
    if (!isEditMode && startMs < Date.now() - 60_000) {
      return 'New shifts cannot start in the past.';
    }
    return '';
  }, [computedIsoRange, isEditMode]);

  const titleError =
    title.trim().length > MAX_SHIFT_TITLE_LENGTH
      ? `Title cannot exceed ${MAX_SHIFT_TITLE_LENGTH} characters`
      : '';

  const notesError =
    notes.trim().length > MAX_SHIFT_NOTES_LENGTH
      ? `Notes cannot exceed ${MAX_SHIFT_NOTES_LENGTH} characters`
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

  const handleReloadLatestShift = async () => {
    if (!activeTeam?.teamId || !selectedShift?.id) return;
    setIsReloadingLatest(true);
    const res = await fetchShiftDetail(activeTeam.teamId, selectedShift.id);
    setIsReloadingLatest(false);

    if (res.success && res.data) {
      const fresh = res.data;
      const freshStart = extractDateAndTimeInTimeZone(fresh.startsAt, userTimeZone);
      const freshEnd = extractDateAndTimeInTimeZone(fresh.endsAt, userTimeZone);
      setAssigneeUserId(fresh.assigneeUserId);
      setDateStr(freshStart.date);
      setStartTimeStr(freshStart.time);
      setEndTimeStr(freshEnd.time);
      setTitle(fresh.title || '');
      setNotes(fresh.notes || '');
      setCurrentVersion(fresh.version);
      setServerError('');
      setServerErrorCode(null);
      showToast({ type: 'info', message: 'Loaded latest shift version.' });
    } else {
      setServerError(res.error?.message || 'Unable to reload latest shift details.');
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

    if (isEditMode && selectedShift) {
      const res = await updateShift(activeTeam.teamId, selectedShift.id, {
        version: currentVersion,
        assigneeUserId,
        startsAt: computedIsoRange.startsAtIso,
        endsAt: computedIsoRange.endsAtIso,
        title: trimmedTitle.length > 0 ? trimmedTitle : null,
        notes: trimmedNotes.length > 0 ? trimmedNotes : null,
      });

      setIsSubmitting(false);

      if (!res.success || !res.data) {
        setServerErrorCode(res.error?.code ?? null);
        setServerError(res.error?.message || 'Unable to update shift.');
        return;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['shifts', activeTeam.teamId] }),
        queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
        queryClient.invalidateQueries({
          queryKey: ['shift', activeTeam.teamId, selectedShift.id],
        }),
      ]);

      showToast({ type: 'success', message: 'Shift updated cleanly.' });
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

    setIsSubmitting(false);

    if (!res.success || !res.data) {
      setServerErrorCode(res.error?.code ?? null);
      setServerError(res.error?.message || 'Unable to create shift.');
      return;
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['shifts', activeTeam.teamId] }),
      queryClient.invalidateQueries({ queryKey: ['upcomingShifts', activeTeam.teamId] }),
    ]);

    showToast({ type: 'success', message: 'Shift created cleanly.' });
    handleBack();
  };

  if (!canManageShifts) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={isEditMode ? 'Edit Shift' : 'Add Shift'}
          onBack={handleBack}
          backLabel={strings.common.back}
        />
        <View style={styles.guardContainer}>
          <EmptyState
            icon={<ShieldAlert size={24} color={theme.semantic.error.text} strokeWidth={2} />}
            title={strings.notFound.titleForbidden}
            message="Only team Owners and Managers can create or edit shifts."
            actionLabel="Return to Schedule"
            actionVariant="primary"
            onAction={handleBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScreenHeader
          title={isEditMode ? 'Edit Shift' : 'Add Shift'}
          subtitle={`${activeTeam?.teamName || 'Workspace'} · ${userTimeZone}`}
          onBack={handleBack}
          backLabel={strings.common.cancel}
        />

        <ScrollView
          style={styles.flexOne}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {isOffline && <OfflineBanner style={styles.bannerSpacing} />}

            {isWorkspaceRestricted && (
              <ErrorBanner
                message="Shift scheduling requires an active subscription. Resolve billing status in Settings > Billing before saving."
                style={styles.bannerSpacing}
              />
            )}

            {serverError ? (
              <Card
                style={{
                  ...styles.conflictCard,
                  backgroundColor: theme.semantic.error.bg,
                  borderColor: theme.semantic.error.border,
                }}
              >
                <Text style={[styles.conflictTitle, { color: theme.semantic.error.text }]}>
                  {serverErrorCode === 'SHIFT_OVERLAP'
                    ? 'Overlapping Shift Conflict'
                    : serverErrorCode === 'STALE_VERSION'
                      ? 'Shift Modified by Another Manager'
                      : 'Unable to Save Shift'}
                </Text>
                <Text style={[styles.conflictMessage, { color: theme.semantic.error.text }]}>
                  {serverError}
                </Text>
                {serverErrorCode === 'STALE_VERSION' && isEditMode && (
                  <Button
                    label="Reload Latest Shift"
                    variant="outline"
                    size="sm"
                    leftIcon={
                      <RefreshCw size={15} color={theme.brand.accent} strokeWidth={2} />
                    }
                    onPress={handleReloadLatestShift}
                    isLoading={isReloadingLatest}
                    accessibilityLabel="Reload latest shift details"
                    style={styles.reloadButton}
                  />
                )}
              </Card>
            ) : null}

            {/* 1. Assignee Selection */}
            <Card style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                Team Member
              </Text>
              <Text style={[styles.sectionHint, { color: theme.text.secondary }]}>
                Assign this shift to an active workspace member.
              </Text>

              {membersQuery.isLoading ? (
                <ListSkeleton count={2} variant="member" />
              ) : membersQuery.error ? (
                <View style={styles.memberErrorBox}>
                  <ErrorBanner
                    message={
                      membersQuery.error instanceof Error
                        ? membersQuery.error.message
                        : 'Unable to fetch team members.'
                    }
                  />
                  <Button
                    label={strings.common.retry}
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      void membersQuery.refetch();
                    }}
                    accessibilityLabel="Retry loading team members"
                  />
                </View>
              ) : (
                <View style={styles.memberList}>
                  {(membersQuery.data ?? []).map((member) => {
                    const selected = member.userId === assigneeUserId;
                    return (
                      <Pressable
                        key={member.userId}
                        onPress={() => setAssigneeUserId(member.userId)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        accessibilityLabel={`Assign to ${member.displayName}, ${member.role}`}
                        style={({ pressed }) => [
                          styles.memberRow,
                          {
                            backgroundColor: selected
                              ? theme.brand.subtleBg
                              : pressed
                                ? theme.surface.inset
                                : theme.surface.card,
                            borderColor: selected
                              ? theme.brand.accent
                              : theme.border.subtle,
                          },
                        ]}
                      >
                        <View style={styles.memberIdentity}>
                          <Avatar
                            name={member.displayName}
                            size="sm"
                            variant={selected ? 'brand' : 'neutral'}
                          />
                          <View style={styles.memberText}>
                            <Text style={[styles.memberName, { color: theme.text.primary }]}>
                              {member.displayName}
                            </Text>
                            <StatusBadge label={member.role} variant="neutral" size="sm" />
                          </View>
                        </View>
                        {selected && (
                          <Check size={18} color={theme.brand.accent} strokeWidth={2.5} />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </Card>

            {/* 2. Date & Time Window */}
            <Card style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                Date & Hours ({userTimeZone})
              </Text>

              <View style={styles.quickChipsRow}>
                <Pressable
                  onPress={() => setDateStr((prev) => shiftCalendarDateByDays(prev, -1))}
                  style={({ pressed }) => [
                    styles.chipButton,
                    {
                      backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Previous day"
                >
                  <Text style={[styles.chipText, { color: theme.text.primary }]}>-1 Day</Text>
                </Pressable>

                <Pressable
                  onPress={() => setDateStr(formatDateKeyInTimeZone(new Date(), userTimeZone))}
                  style={({ pressed }) => [
                    styles.chipButton,
                    {
                      backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Set date to today"
                >
                  <Text style={[styles.chipText, { color: theme.brand.accent }]}>Today</Text>
                </Pressable>

                <Pressable
                  onPress={() => setDateStr((prev) => shiftCalendarDateByDays(prev, 1))}
                  style={({ pressed }) => [
                    styles.chipButton,
                    {
                      backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Next day"
                >
                  <Text style={[styles.chipText, { color: theme.text.primary }]}>+1 Day</Text>
                </Pressable>
              </View>

              <TextField
                label="Shift Date (YYYY-MM-DD)"
                value={dateStr}
                onChangeText={setDateStr}
                placeholder="2026-11-15"
                keyboardType="numbers-and-punctuation"
                autoCapitalize="none"
                accessibilityLabel="Shift date"
              />

              <View style={styles.timeRow}>
                <View style={styles.timeCol}>
                  <TextField
                    label="Start (HH:mm)"
                    value={startTimeStr}
                    onChangeText={setStartTimeStr}
                    placeholder="09:00"
                    keyboardType="numbers-and-punctuation"
                    autoCapitalize="none"
                    accessibilityLabel="Shift start time"
                  />
                </View>
                <View style={styles.timeCol}>
                  <TextField
                    label="End (HH:mm)"
                    value={endTimeStr}
                    onChangeText={setEndTimeStr}
                    placeholder="17:00"
                    keyboardType="numbers-and-punctuation"
                    autoCapitalize="none"
                    accessibilityLabel="Shift end time"
                  />
                </View>
              </View>

              {/* Quick Time Presets */}
              <View style={styles.quickChipsRow}>
                {TIME_PRESETS.map((preset) => (
                  <Pressable
                    key={preset.id}
                    onPress={() => {
                      setStartTimeStr(preset.start);
                      setEndTimeStr(preset.end);
                    }}
                    style={({ pressed }) => [
                      styles.chipButton,
                      {
                        backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
                        borderColor: theme.border.subtle,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Use preset ${preset.label}`}
                  >
                    <Text style={[styles.chipText, { color: theme.text.secondary }]}>
                      {preset.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {/* Overnight Summary / Validation Feedback */}
              <View
                style={[
                  styles.summaryPill,
                  {
                    backgroundColor: timeValidationError
                      ? theme.semantic.error.bg
                      : theme.brand.subtleBg,
                    borderColor: timeValidationError
                      ? theme.semantic.error.border
                      : theme.brand.subtleBorder,
                  },
                ]}
              >
                {computedIsoRange?.isOvernight ? (
                  <Moon size={16} color={theme.brand.accent} strokeWidth={2} />
                ) : (
                  <Clock
                    size={16}
                    color={timeValidationError ? theme.semantic.error.text : theme.brand.accent}
                    strokeWidth={2}
                  />
                )}
                <Text
                  style={[
                    styles.summaryPillText,
                    {
                      color: timeValidationError
                        ? theme.semantic.error.text
                        : theme.brand.subtleText,
                    },
                  ]}
                >
                  {timeValidationError
                    ? timeValidationError
                    : `Duration ${previewDuration}${
                        computedIsoRange?.isOvernight ? ' · Ends next day (overnight)' : ''
                      }`}
                </Text>
              </View>
            </Card>

            {/* 3. Role / Title & Notes */}
            <Card style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                Role & Notes
              </Text>

              <TextField
                label={`Shift Label / Station (${title.trim().length}/${MAX_SHIFT_TITLE_LENGTH})`}
                value={title}
                onChangeText={setTitle}
                placeholder="e.g. Front Desk, Kitchen Open"
                errorText={titleError || undefined}
                maxLength={MAX_SHIFT_TITLE_LENGTH + 10}
                accessibilityLabel="Shift label or station"
              />

              <TextField
                label={`Notes for Assignee (${notes.trim().length}/${MAX_SHIFT_NOTES_LENGTH})`}
                value={notes}
                onChangeText={setNotes}
                placeholder="Optional handoff or opening checklist..."
                errorText={notesError || undefined}
                multiline
                numberOfLines={3}
                maxLength={MAX_SHIFT_NOTES_LENGTH + 20}
                accessibilityLabel="Shift notes for assignee"
              />
            </Card>

            <View style={styles.actionsRow}>
              <Button
                label={isEditMode ? 'Save Changes' : 'Publish Shift'}
                variant="primary"
                size="lg"
                isLoading={isSubmitting}
                isDisabled={!canSubmit}
                onPress={handleSave}
                accessibilityLabel={isEditMode ? 'Save shift changes' : 'Publish new shift'}
              />
              <Button
                label={strings.common.cancel}
                variant="outline"
                size="lg"
                isDisabled={isSubmitting}
                onPress={handleBack}
                accessibilityLabel="Cancel shift edits"
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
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
    padding: spacing[4],
    justifyContent: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scrollContent: {
    padding: spacing[4],
    paddingBottom: spacing[12],
  },
  innerContainer: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  conflictCard: {
    marginBottom: spacing[4],
  },
  conflictTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  conflictMessage: {
    ...typography.meta,
  },
  reloadButton: {
    marginTop: spacing[3],
    alignSelf: 'flex-start',
  },
  sectionCard: {
    marginBottom: spacing[4],
  },
  sectionTitle: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  sectionHint: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  memberList: {
    gap: spacing[2],
  },
  memberErrorBox: {
    gap: spacing[2],
    alignItems: 'flex-start',
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing[3],
    borderWidth: 1,
    borderRadius: radii.md,
    minHeight: spacing[12],
  },
  memberIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    flex: 1,
  },
  memberText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  memberName: {
    ...typography.bodyMedium,
    fontWeight: '600',
    flexShrink: 1,
  },
  quickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  chipButton: {
    minHeight: 40,
    paddingHorizontal: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: {
    ...typography.caption,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  timeRow: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  timeCol: {
    flex: 1,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2] + 2,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  summaryPillText: {
    ...typography.caption,
    fontWeight: '600',
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    gap: spacing[3],
    marginTop: spacing[2],
  },
});
