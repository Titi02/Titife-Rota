/**
 * Rota Mobile — RequestSwapScreen (Stage S2 & S3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-075, OQ-08 & Section 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md & .agents/skills/rota-screen-design/SKILL.md
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarOff,
  CheckCircle2,
  Info,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import { useAppStore } from '../state/appStore';
import { fetchShiftDetail } from '../services/scheduleApi';
import { TeamMemberSummary, fetchTeamMembers } from '../services/teamApi';
import {
  SwapRequest,
  applyOptimisticSwapCreateToCache,
  canUserInitiateSwapForShift,
  createSwapRequest,
  filterEligibleSwapColleagues,
  formatSwapApiErrorMessage,
  generateSwapIdempotencyKey,
  hasNoEligibleApproverRisk,
  invalidateSwapRelatedQueries,
  reconcileOptimisticSwapInCache,
  rollbackSwapCacheSnapshot,
} from '../services/swapApi';
import { calculateShiftDuration, formatShiftTimes } from '../utils/dateUtils';
import { formatRoleLabel, isOwnerRole, isTeamWriteRestricted, tryNormalizeRole } from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, radii, spacing } from '../theme/spacing';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { TextField } from '../components/ui/TextField';

const MAX_NOTE_LENGTH = 500;

export const RequestSwapScreen: React.FC = () => {
  const {
    selectedShift,
    routeTokens,
    activeTeam,
    user,
    userTimeZone,
    goBack,
    canGoBack,
    navigateTo,
    navigateToSchedule,
    navigateToSwap,
  } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId ?? '';
  const targetShiftId = selectedShift?.id ?? routeTokens.shiftId ?? null;
  const isFixture = Boolean(selectedShift?.isFixture);
  const isOwner = isOwnerRole(activeTeam?.role);
  const effectiveAccessState = activeTeam?.accessState ?? 'UNKNOWN';
  const isRestricted = isTeamWriteRestricted(effectiveAccessState);

  const [selectedColleagueId, setSelectedColleagueId] = useState<string | null>(null);
  const [note, setNote] = useState<string>('');
  const [submitError, setSubmitError] = useState<string>('');

  // Stable idempotency key per distinct submission intent so retries reuse the same key
  // while modified payloads automatically allocate a new key.
  const idempotencyIntentRef = useRef<{ signature: string; key: string } | null>(null);
  const submissionLockRef = useRef<boolean>(false);

  const handleBack = useCallback(() => {
    if (canGoBack) {
      goBack();
    } else {
      navigateToSchedule();
    }
  }, [canGoBack, goBack, navigateToSchedule]);

  const shiftQuery = useQuery({
    queryKey: ['shift', teamId, targetShiftId],
    queryFn: async () => {
      if (!teamId || !targetShiftId) {
        throw new Error('Shift reference unavailable.');
      }
      const res = await fetchShiftDetail(teamId, targetShiftId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Shift not found.');
      }
      return res.data;
    },
    initialData: selectedShift ?? undefined,
    enabled: Boolean(teamId && targetShiftId && !isFixture),
  });

  const liveShift = shiftQuery.data ?? selectedShift;

  const membersQuery = useQuery({
    queryKey: queryKeys.teamMembers(teamId),
    queryFn: async () => {
      if (!teamId) throw new Error('No active workspace selected.');
      const res = await fetchTeamMembers(teamId);
      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to load workspace members.');
      }
      return res.data;
    },
    enabled: Boolean(teamId),
  });

  const allMembers = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const eligibleColleagues = useMemo(
    () => filterEligibleSwapColleagues(allMembers, user?.id),
    [allMembers, user?.id]
  );

  const selectedColleague: TeamMemberSummary | null = useMemo(
    () => eligibleColleagues.find((m) => m.userId === selectedColleagueId) ?? null,
    [eligibleColleagues, selectedColleagueId]
  );

  // Clear selection if user switched team or colleague list no longer includes selection
  useEffect(() => {
    if (
      selectedColleagueId &&
      eligibleColleagues.length > 0 &&
      !eligibleColleagues.some((m) => m.userId === selectedColleagueId)
    ) {
      setSelectedColleagueId(null);
    }
  }, [eligibleColleagues, selectedColleagueId]);

  const currentNoteNormalized = note.trim();
  const requestSignature = `${teamId}:${liveShift?.id ?? ''}:${selectedColleagueId ?? ''}:${currentNoteNormalized}`;

  useEffect(() => {
    if (
      idempotencyIntentRef.current &&
      idempotencyIntentRef.current.signature !== requestSignature
    ) {
      idempotencyIntentRef.current = null;
    }
  }, [requestSignature]);

  const initiateEligibility = liveShift
    ? canUserInitiateSwapForShift(liveShift, user?.id)
    : { allowed: false, reason: 'No shift selected.' };

  const noApproverRisk = useMemo(
    () => hasNoEligibleApproverRisk(allMembers, user?.id, selectedColleagueId),
    [allMembers, selectedColleagueId, user?.id]
  );

  const createSwapMutation = useMutation({
    mutationFn: async (vars: {
      shiftId: string;
      targetUserId: string;
      note: string | null;
      idempotencyKey: string;
      optimisticSwap: SwapRequest;
    }) => {
      const res = await createSwapRequest(
        teamId,
        {
          shiftId: vars.shiftId,
          targetUserId: vars.targetUserId,
          note: vars.note,
        },
        { idempotencyKey: vars.idempotencyKey }
      );

      if (!res.success || !res.data) {
        throw res.error ?? new Error('Unable to create swap request.');
      }

      return res.data;
    },
    onMutate: async (vars) => {
      setSubmitError('');
      await queryClient.cancelQueries({ queryKey: queryKeys.swapsAll(teamId) });
      const snapshot = applyOptimisticSwapCreateToCache(
        queryClient,
        teamId,
        vars.optimisticSwap
      );
      return { snapshot };
    },
    onError: (err: unknown, _vars, context) => {
      submissionLockRef.current = false;
      rollbackSwapCacheSnapshot(queryClient, context?.snapshot);
      setSubmitError(
        formatSwapApiErrorMessage(err as Parameters<typeof formatSwapApiErrorMessage>[0])
      );
    },
    onSuccess: async (createdSwap, vars) => {
      submissionLockRef.current = false;
      idempotencyIntentRef.current = null;
      showToast({
        type: 'success',
        message: 'Swap request sent to your colleague.',
      });
      reconcileOptimisticSwapInCache(queryClient, teamId, vars.optimisticSwap.id, createdSwap);
      await invalidateSwapRelatedQueries(queryClient, teamId, {
        swapId: createdSwap.id,
        shiftId: createdSwap.shiftId,
      });
      navigateToSwap(createdSwap);
    },
  });

  const handleSubmit = () => {
    if (
      submissionLockRef.current ||
      createSwapMutation.isPending ||
      !liveShift ||
      !selectedColleague ||
      !user ||
      !initiateEligibility.allowed ||
      isOffline ||
      isRestricted
    ) {
      return;
    }

    if (currentNoteNormalized.length > MAX_NOTE_LENGTH) {
      setSubmitError(`Swap note cannot exceed ${MAX_NOTE_LENGTH} characters.`);
      return;
    }

    if (
      !idempotencyIntentRef.current ||
      idempotencyIntentRef.current.signature !== requestSignature
    ) {
      idempotencyIntentRef.current = {
        signature: requestSignature,
        key: generateSwapIdempotencyKey(),
      };
    }

    const idempotencyKey = idempotencyIntentRef.current.key;
    const nowIso = new Date().toISOString();
    const optimisticSwap: SwapRequest = {
      id: `optimistic-${idempotencyKey}`,
      teamId,
      shiftId: liveShift.id,
      requesterUserId: user.id,
      requesterName: user.displayName || 'You',
      requesterRole: activeTeam?.role ?? null,
      targetUserId: selectedColleague.userId,
      targetName: selectedColleague.displayName,
      targetRole: tryNormalizeRole(selectedColleague.role),
      status: 'PENDING_COLLEAGUE',
      requesterNote: currentNoteNormalized.length > 0 ? currentNoteNormalized : null,
      decisionReason: null,
      cancelReason: null,
      decidedByUserId: null,
      decidedByName: null,
      targetRespondedAt: null,
      decidedAt: null,
      shiftStartsAt: liveShift.startsAt,
      shiftEndsAt: liveShift.endsAt,
      shiftTitle: liveShift.title ?? liveShift.station ?? null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    submissionLockRef.current = true;
    createSwapMutation.mutate({
      shiftId: liveShift.id,
      targetUserId: selectedColleague.userId,
      note: currentNoteNormalized.length > 0 ? currentNoteNormalized : null,
      idempotencyKey,
      optimisticSwap,
    });
  };

  if (shiftQuery.isLoading && !liveShift) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.swaps.requestTitle}
          onBack={handleBack}
          backLabel={strings.common.back}
        />
        <View style={styles.loadingContainer}>
          <ListSkeleton count={2} variant="shift" />
        </View>
      </SafeAreaView>
    );
  }

  if (!liveShift) {
    return (
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader
          title={strings.swaps.requestTitle}
          onBack={handleBack}
          backLabel={strings.common.back}
        />
        <View style={styles.emptyContainer}>
          <EmptyState
            icon={<CalendarOff size={24} color={theme.brand.accent} strokeWidth={2} />}
            title="Shift Unavailable"
            message="Select one of your upcoming shifts from the schedule to request a swap."
            actionLabel={strings.tabs.schedule}
            actionVariant="primary"
            onAction={navigateToSchedule}
          />
        </View>
      </SafeAreaView>
    );
  }

  const { timeRange } = formatShiftTimes(
    liveShift.startsAt,
    liveShift.endsAt,
    userTimeZone
  );
  const duration = calculateShiftDuration(liveShift.startsAt, liveShift.endsAt);
  const shiftDateLabel = new Date(liveShift.startsAt).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: userTimeZone || undefined,
  });

  const submitDisabled =
    !selectedColleagueId ||
    !initiateEligibility.allowed ||
    isOffline ||
    isRestricted ||
    createSwapMutation.isPending ||
    currentNoteNormalized.length > MAX_NOTE_LENGTH;

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScreenHeader
          title={strings.swaps.requestTitle}
          subtitle={`Times in ${userTimeZone}`}
          onBack={handleBack}
          backLabel={strings.common.back}
        />

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {isOffline ? <OfflineBanner style={styles.bannerSpacing} /> : null}

            {effectiveAccessState !== 'ACTIVE' ? (
              <RestrictedBanner
                type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
                graceDay={1}
                isOwner={isOwner}
                onPressAction={() => navigateTo('billing')}
                style={styles.bannerSpacing}
              />
            ) : null}

            {!initiateEligibility.allowed && initiateEligibility.reason ? (
              <View
                style={[
                  styles.warningBox,
                  {
                    backgroundColor: theme.semantic.warning.bg,
                    borderColor: theme.semantic.warning.border,
                  },
                ]}
              >
                <AlertTriangle size={16} color={theme.semantic.warning.text} strokeWidth={2} />
                <Text style={[styles.warningText, { color: theme.semantic.warning.text }]}>
                  {initiateEligibility.reason}
                </Text>
              </View>
            ) : null}

            {submitError ? (
              <ErrorBanner
                message={submitError}
                onDismiss={() => setSubmitError('')}
                style={styles.bannerSpacing}
              />
            ) : null}

            {/* Selected Shift Summary Card */}
            <Card style={styles.sectionCard}>
              <View style={styles.shiftHeaderRow}>
                <View style={styles.shiftHeaderLeft}>
                  <ArrowLeftRight size={16} color={theme.brand.accent} strokeWidth={2} />
                  <Text style={[styles.sectionEyebrow, { color: theme.brand.accent }]}>
                    Shift to Hand Over
                  </Text>
                </View>
                <StatusBadge label={strings.common.youBadge} variant="brand" size="sm" />
              </View>

              <Text style={[styles.shiftTitle, { color: theme.text.primary }]}>
                {liveShift.title || liveShift.station || 'Scheduled Shift'}
              </Text>
              <Text style={[styles.shiftDate, { color: theme.text.secondary }]}>
                {shiftDateLabel}
              </Text>

              <View style={styles.shiftTimeRow}>
                <Text style={[styles.shiftTimeTabular, { color: theme.text.primary }]}>
                  {timeRange}
                </Text>
                <Text style={[styles.shiftDurationTabular, { color: theme.text.muted }]}>
                  ({duration})
                </Text>
              </View>
            </Card>

            {/* Provisional One-Way Takeover Explainer */}
            <View
              style={[
                styles.explainerBox,
                {
                  backgroundColor: theme.brand.subtleBg,
                  borderColor: theme.brand.subtleBorder,
                },
              ]}
            >
              <Info size={18} color={theme.brand.subtleText} strokeWidth={2} />
              <View style={styles.explainerContent}>
                <Text style={[styles.explainerTitle, { color: theme.brand.subtleText }]}>
                  {strings.swaps.takeoverExplainerTitle}
                </Text>
                <Text style={[styles.explainerBody, { color: theme.brand.subtleText }]}>
                  {strings.swaps.takeoverExplainerBody}
                </Text>
              </View>
            </View>

            {/* Eligible Colleague Selector */}
            <Card style={styles.sectionCard}>
              <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
                {strings.swaps.selectColleagueLabel}
              </Text>

              {membersQuery.isLoading && eligibleColleagues.length === 0 ? (
                <ListSkeleton count={3} variant="member" />
              ) : membersQuery.isError && eligibleColleagues.length === 0 ? (
                <View>
                  <ErrorBanner
                    message={formatSwapApiErrorMessage(membersQuery.error)}
                  />
                  <Button
                    label={strings.common.retry}
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      void membersQuery.refetch();
                    }}
                    accessibilityLabel={strings.common.retry}
                    style={styles.retryMembersBtn}
                  />
                </View>
              ) : eligibleColleagues.length === 0 ? (
                <EmptyState
                  icon={<Users size={22} color={theme.brand.accent} strokeWidth={2} />}
                  title={strings.swaps.emptyColleaguesTitle}
                  message={strings.swaps.emptyColleaguesMessage}
                />
              ) : (
                <View style={styles.colleagueList}>
                  {eligibleColleagues.map((member) => {
                    const isSelected = member.userId === selectedColleagueId;
                    const normalizedRole = tryNormalizeRole(member.role) ?? 'Staff';
                    return (
                      <Pressable
                        key={member.userId}
                        onPress={() => {
                          setSelectedColleagueId(member.userId);
                          setSubmitError('');
                        }}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={`Select ${member.displayName} (${formatRoleLabel(normalizedRole)})`}
                        style={({ pressed }) => [
                          styles.colleagueRow,
                          {
                            backgroundColor: isSelected
                              ? theme.brand.subtleBg
                              : theme.surface.inset,
                            borderColor: isSelected
                              ? theme.brand.accent
                              : theme.border.default,
                          },
                          pressed && { opacity: 0.85 },
                        ]}
                      >
                        <View style={styles.colleagueInfo}>
                          <Avatar
                            name={member.displayName}
                            size="sm"
                            variant={isSelected ? 'brand' : 'neutral'}
                          />
                          <View style={styles.colleagueTextCol}>
                            <Text
                              style={[styles.colleagueName, { color: theme.text.primary }]}
                              numberOfLines={1}
                            >
                              {member.displayName}
                            </Text>
                            <Text style={[styles.colleagueRole, { color: theme.text.secondary }]}>
                              {formatRoleLabel(normalizedRole)}
                            </Text>
                          </View>
                        </View>

                        {isSelected ? (
                          <CheckCircle2
                            size={20}
                            color={theme.brand.accent}
                            strokeWidth={2.2}
                          />
                        ) : (
                          <View
                            style={[
                              styles.radioCircle,
                              { borderColor: theme.border.default },
                            ]}
                          />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {noApproverRisk ? (
                <View
                  style={[
                    styles.advisoryBox,
                    {
                      backgroundColor: theme.semantic.warning.bg,
                      borderColor: theme.semantic.warning.border,
                    },
                  ]}
                >
                  <AlertTriangle size={16} color={theme.semantic.warning.text} strokeWidth={2} />
                  <Text style={[styles.advisoryText, { color: theme.semantic.warning.text }]}>
                    Another Owner or Manager who is not part of this swap must approve it before the shift transfers.
                  </Text>
                </View>
              ) : null}
            </Card>

            {/* Optional Note Field */}
            <Card style={styles.sectionCard}>
              <TextField
                label={strings.swaps.noteLabel}
                placeholder={strings.swaps.notePlaceholder}
                value={note}
                onChangeText={(text) => {
                  setNote(text);
                  setSubmitError('');
                }}
                multiline
                maxLength={MAX_NOTE_LENGTH}
                accessibilityLabel={strings.swaps.noteLabel}
                helperText={`${note.trim().length}/${MAX_NOTE_LENGTH} characters`}
              />
            </Card>

            {/* Primary Thumb-Zone Submit Action */}
            <View style={styles.submitContainer}>
              <Button
                label={strings.swaps.submitRequestAction}
                variant="primary"
                size="lg"
                isDisabled={submitDisabled}
                isLoading={createSwapMutation.isPending}
                onPress={handleSubmit}
                accessibilityLabel={strings.swaps.submitRequestAction}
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
  flex: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  emptyContainer: {
    flex: 1,
    padding: spacing[4],
    justifyContent: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scrollContent: {
    padding: spacing[4],
    paddingBottom: spacing[8],
  },
  innerContainer: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  bannerSpacing: {
    marginBottom: spacing[3],
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginBottom: spacing[3],
  },
  warningText: {
    ...typography.meta,
    flex: 1,
  },
  sectionCard: {
    marginBottom: spacing[4],
  },
  shiftHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[2],
  },
  shiftHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  sectionEyebrow: {
    ...typography.caption,
    fontFamily: typography.headline.fontFamily,
  },
  shiftTitle: {
    ...typography.title2,
    marginBottom: spacing[1],
  },
  shiftDate: {
    ...typography.body,
    marginBottom: spacing[1],
  },
  shiftTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[1],
  },
  shiftTimeTabular: {
    ...typography.bodyMedium,
    fontVariant: ['tabular-nums'],
  },
  shiftDurationTabular: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  explainerBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginBottom: spacing[4],
  },
  explainerContent: {
    flex: 1,
  },
  explainerTitle: {
    ...typography.caption,
    fontFamily: typography.headline.fontFamily,
    marginBottom: 2,
  },
  explainerBody: {
    ...typography.meta,
  },
  retryMembersBtn: {
    alignSelf: 'flex-start',
  },
  sectionTitle: {
    ...typography.headline,
    marginBottom: spacing[3],
  },
  colleagueList: {
    gap: spacing[2],
  },
  colleagueRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.md,
    borderWidth: 1.5,
  },
  colleagueInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    flex: 1,
  },
  colleagueTextCol: {
    flex: 1,
  },
  colleagueName: {
    ...typography.bodyMedium,
  },
  colleagueRole: {
    ...typography.meta,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  advisoryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[3],
    padding: spacing[2],
    borderRadius: radii.md,
    borderWidth: 1,
  },
  advisoryText: {
    ...typography.caption,
    flex: 1,
  },
  submitContainer: {
    marginTop: spacing[1],
  },
});

