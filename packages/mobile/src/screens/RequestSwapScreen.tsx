/**
 * Rota Mobile, RequestSwapScreen (redesign: design-reference RequestSwap)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-069..FR-075, OQ-08 & Section 12
 *
 * Mint "Shift to cover" summary, the replacement colleague radio list, an optional note, the
 * one-way takeover explainer and "Send swap request". Idempotency, the submission lock,
 * optimistic cache updates and rollback, eligibility and the approver-risk notice are unchanged.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, CalendarOff, Users } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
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
import { accessStateToBannerStatus, formatRoleLabel, isOwnerRole, shouldShowSubscriptionBanner, tryNormalizeRole } from '../utils/roles';
import { isAuthorizationTeardownError } from '../utils/authorizationErrors';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, layout, spacing } from '../theme/spacing';
import { Avatar } from '../components/ui/Avatar';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { DateTile } from '../components/ui/DateTile';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { ListGroup } from '../components/ui/ListGroup';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RadioRow } from '../components/ui/RadioCard';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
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

  const teamId = activeTeam?.teamId ?? '';
  const targetShiftId = selectedShift?.id ?? routeTokens.shiftId ?? null;
  const isFixture = Boolean(selectedShift?.isFixture);
  const isOwner = isOwnerRole(activeTeam?.role);
  // BUG-036: swap requests require fresh authoritative team access.
  const {
    isRestricted,
    isVerificationError,
    retryVerification,
    teamDetailsQuery,
  } = useTeamWriteAccess();
  const effectiveAccessState =
    teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;

  const [selectedColleagueId, setSelectedColleagueId] = useState<string | null>(null);
  const [note, setNote] = useState<string>('');
  const [submitError, setSubmitError] = useState<string>('');
  const { scrollViewRef, scrollToError } = useFormScrollToError();
  const [showDiscardModal, setShowDiscardModal] = useState<boolean>(false);
  const [bypassPreventRemove, setBypassPreventRemove] = useState<boolean>(false);
  const bypassRef = useRef<boolean>(false);
  const pendingActionRef = useRef<any>(null);
  // Synchronous refs prevent rapid repeated back/remove events from queueing
  // duplicate dialogs or dispatching a discarded action more than once.
  const discardPromptOpenRef = useRef<boolean>(false);
  const discardHandledRef = useRef<boolean>(false);
  const mountedTeamIdRef = useRef<string | null>(activeTeam?.teamId ?? null);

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

  const isDirty = useMemo(() => {
    return selectedColleagueId !== null || note.trim().length > 0;
  }, [selectedColleagueId, note]);

  const shiftQuery = useQuery({
    queryKey: queryKeys.shiftDetail(teamId, targetShiftId ?? ''),
    queryFn: async () => {
      if (!teamId || !targetShiftId) {
        throw new Error(strings.shiftDetail.referenceUnavailable);
      }
      const res = await fetchShiftDetail(teamId, targetShiftId);
      if (!res.success || !res.data) {
        // Preserve the structured 401/403 signal for dirty-form teardown.
        if (res.error) throw res.error;
        throw new Error(strings.shiftDetail.loadFailed);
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
      if (!teamId) throw new Error(strings.swaps.noWorkspace);
      const res = await fetchTeamMembers(teamId);
      if (!res.success || !res.data) {
        throw res.error ?? new Error(strings.swaps.membersLoadFailed);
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

  // Mandatory sign-out, session expiry, membership revocation and confirmed
  // 401/403 authorization failures must proceed immediately. Generic query
  // errors must not silently discard unsaved changes.
  const hasAuthorizationFailure =
    isAuthorizationTeardownError(shiftQuery.error) ||
    isAuthorizationTeardownError(membersQuery.error);
  const isAuthTornDown =
    !user ||
    !activeTeam ||
    activeTeam.teamId !== mountedTeamIdRef.current ||
    hasAuthorizationFailure;

  const shouldPreventRemove =
    isDirty &&
    !submissionLockRef.current &&
    !bypassPreventRemove &&
    !bypassRef.current &&
    !isAuthTornDown;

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

  const handleConfirmDiscard = useCallback(() => {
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
  }, [handleBack, navigation]);

  const handleCancelDiscard = useCallback(() => {
    discardPromptOpenRef.current = false;
    discardHandledRef.current = false;
    setShowDiscardModal(false);
    pendingActionRef.current = null;
  }, []);

  const handleRequestLeave = useCallback(() => {
    if (discardPromptOpenRef.current || discardHandledRef.current) return;
    if (shouldPreventRemove) {
      discardPromptOpenRef.current = true;
      setShowDiscardModal(true);
    } else {
      handleBack();
    }
  }, [shouldPreventRemove, handleBack]);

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
    ? canUserInitiateSwapForShift(liveShift, user?.id, {
      memberCount: allMembers.length > 0 ? allMembers.length : teamDetailsQuery.data?.memberCount,
    })
    : { allowed: false, reason: strings.swaps.noShiftSelected };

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
        throw res.error ?? new Error(strings.swaps.createFailed);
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
      const msg = formatSwapApiErrorMessage(
        err as Parameters<typeof formatSwapApiErrorMessage>[0]
      );
      setSubmitError(msg);
      scrollToError({ message: msg });
    },
    onSuccess: async (createdSwap, vars) => {
      bypassRef.current = true;
      setBypassPreventRemove(true);
      submissionLockRef.current = false;
      idempotencyIntentRef.current = null;
      showToast({
        type: 'success',
        message: strings.swaps.sentToast,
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
      const msg = strings.swaps.noteTooLong(MAX_NOTE_LENGTH);
      setSubmitError(msg);
      scrollToError({ message: msg });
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
        <ScreenHeader title={strings.swaps.requestTitle} onBack={handleBack} />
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
        <ScreenHeader title={strings.swaps.requestTitle} onBack={handleBack} />
        <View style={styles.emptyContainer}>
          <EmptyState
            iconComponent={CalendarOff}
            tone="amber"
            variant="plain"
            title={strings.swaps.shiftUnavailableTitle}
            message={strings.swaps.shiftUnavailableMessage}
            actionLabel={strings.shiftDetail.backToSchedule}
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
  const shiftStart = new Date(liveShift.startsAt);
  const tz = userTimeZone || undefined;
  const dateParts = {
    weekday: shiftStart.toLocaleDateString('en-GB', { weekday: 'short', timeZone: tz }),
    day: shiftStart.toLocaleDateString('en-GB', { day: 'numeric', timeZone: tz }),
    month: shiftStart.toLocaleDateString('en-GB', { month: 'short', timeZone: tz }),
  };
  const shiftDateLabel = shiftStart.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: tz,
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
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScreenHeader
          title={strings.swaps.requestTitle}
          subtitle={strings.shiftDetail.timesIn(userTimeZone)}
          onBack={handleRequestLeave}
        />

        <ScrollView
          ref={scrollViewRef}
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {isOffline ? <OfflineBanner /> : null}

          {shouldShowSubscriptionBanner(effectiveAccessState) ? (
            <RestrictedBanner
              type={toRestrictedBannerType(effectiveAccessState)}
              graceDay={1}
              isOwner={isOwner}
              onPressAction={() => navigateTo('billing')}
              style={styles.flush}
            />
          ) : isVerificationError && !isOffline ? (
            <Banner
              tone="warning"
              title={strings.banners.verificationErrorTitle}
              message={strings.banners.verificationErrorMessage}
              actionLabel={strings.banners.verificationErrorAction}
              onAction={() => void retryVerification()}
            />
          ) : null}

          {!initiateEligibility.allowed &&
            initiateEligibility.reason &&
            !createSwapMutation.isPending &&
            !createSwapMutation.isSuccess ? (
            <Banner tone="warning" icon={AlertTriangle} message={initiateEligibility.reason} />
          ) : null}

          {submitError ? <ErrorBanner message={submitError} onDismiss={() => setSubmitError('')} /> : null}

          {/* Shift to cover */}
          <Card
            variant="mint"
            style={styles.summaryCard}
            accessibilityLabel={`${strings.swaps.shiftToCover}, ${liveShift.title || liveShift.station || strings.shiftDetail.fallbackTitle}, ${shiftDateLabel}, ${timeRange}`}
          >
            <DateTile weekday={dateParts.weekday} day={dateParts.day} month={dateParts.month} />
            <View style={styles.summaryText}>
              <Text style={[styles.summaryEyebrow, { color: theme.brand.subtleText }]}>{strings.swaps.shiftToCover}</Text>
              <View style={styles.summaryTitleRow}>
                <Text style={[styles.summaryTitle, { color: theme.text.primary }]} numberOfLines={2}>
                  {liveShift.title || liveShift.station || strings.shiftDetail.fallbackTitle}
                </Text>
                <StatusBadge label={strings.common.youBadge} variant="brand" />
              </View>
              <Text style={[styles.summaryMeta, { color: theme.brand.subtleText }]}>
                {strings.shifts.rangeWithDuration(timeRange, duration)}
              </Text>
            </View>
          </Card>

          {/* Colleague picker */}
          <View style={styles.section}>
            <Text style={[styles.fieldLabel, { color: theme.text.strong }]}>{strings.swaps.selectColleagueLabel}</Text>
            {membersQuery.isLoading && eligibleColleagues.length === 0 ? (
              <ListSkeleton count={3} variant="member" />
            ) : membersQuery.isError && eligibleColleagues.length === 0 ? (
              <View style={styles.section}>
                <ErrorBanner message={formatSwapApiErrorMessage(membersQuery.error)} />
                <Button
                  label={strings.common.retry}
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    void membersQuery.refetch();
                  }}
                  accessibilityLabel={strings.common.retry}
                  style={styles.retryButton}
                />
              </View>
            ) : eligibleColleagues.length === 0 ? (
              <EmptyState
                iconComponent={Users}
                tone="blue"
                title={strings.swaps.emptyColleaguesTitle}
                message={strings.swaps.emptyColleaguesMessage}
              />
            ) : (
              <ListGroup accessibilityRole="radiogroup" accessibilityLabel={strings.swaps.colleagueA11y}>
                {eligibleColleagues.map((member) => {
                  const normalizedRole = tryNormalizeRole(member.role) ?? 'Staff';
                  return (
                    <RadioRow
                      key={member.userId}
                      title={member.displayName}
                      subtitle={formatRoleLabel(normalizedRole)}
                      leading={<Avatar name={member.displayName} size="lg" />}
                      selected={member.userId === selectedColleagueId}
                      onPress={() => {
                        setSelectedColleagueId(member.userId);
                        setSubmitError('');
                      }}
                    />
                  );
                })}
              </ListGroup>
            )}

            {noApproverRisk ? (
              <Banner tone="warning" icon={AlertTriangle} message={strings.swaps.noApproverRisk} />
            ) : null}
          </View>

          <TextField
            label={strings.swaps.noteLabel}
            labelAccessory={
              <Text style={[styles.counter, { color: theme.text.muted }]}>
                {`${note.trim().length}/${MAX_NOTE_LENGTH}`}
              </Text>
            }
            placeholder={strings.swaps.notePlaceholder}
            value={note}
            onChangeText={(text) => {
              setNote(text);
              setSubmitError('');
            }}
            multiline
            maxLength={MAX_NOTE_LENGTH}
            accessibilityLabel={strings.swaps.noteLabel}
          />

          <Banner
            tone="info"
            title={strings.swaps.takeoverExplainerTitle}
            message={strings.swaps.takeoverExplainerBody}
          />

          <Button
            label={strings.swaps.submitRequestAction}
            variant="primary"
            size="lg"
            isDisabled={submitDisabled}
            isLoading={createSwapMutation.isPending}
            leftIcon={<ArrowLeftRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
            onPress={handleSubmit}
            accessibilityLabel={strings.swaps.submitRequestAction}
          />
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmModal
        visible={showDiscardModal}
        title={strings.swaps.unsavedChangesTitle}
        message={strings.swaps.unsavedChangesMessage}
        confirmLabel={strings.swaps.discardAction}
        cancelLabel={strings.swaps.keepEditingAction}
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
  flex: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    padding: layout.screenPadding,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  emptyContainer: {
    flex: 1,
    padding: layout.screenPadding,
    justifyContent: 'center',
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  flush: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: spacing[4],
  },
  summaryText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  summaryEyebrow: {
    ...typography.label,
    fontSize: 12,
    lineHeight: 16,
  },
  summaryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  summaryTitle: {
    ...typography.cardTitle,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    flexShrink: 1,
  },
  summaryMeta: {
    ...typography.bodySm,
    fontVariant: ['tabular-nums'],
  },
  section: {
    gap: spacing[2],
  },
  fieldLabel: {
    ...typography.label,
  },
  retryButton: {
    alignSelf: 'flex-start',
  },
  counter: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
});
