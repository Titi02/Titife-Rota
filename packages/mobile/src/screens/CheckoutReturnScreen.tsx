/**
 * Rota Mobile, CheckoutReturnScreen (redesign: design-reference CheckoutReturn)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.10 & Section 12.2
 *
 * Centred outcome states (verifying spinner, success, failed, still confirming, and the cold-start
 * reference state) with a details card (reference and status). When verification is still pending
 * after the 30-second window, "Check again" restarts the same server status check; it never
 * retries or re-submits the payment.
 *
 * Financial Integrity Invariants (unchanged):
 * 1. Never treats client redirect or URL params as proof of successful payment.
 * 2. Never activates subscription locally; backend verification is mandatory.
 * 3. Polls GET /v1/teams/:teamId/payments/:paymentAttemptId until terminal state.
 * 4. Stops polling immediately upon terminal state (SUCCESSFUL, FAILED, ABANDONED)
 *    or after a 30-second timeout.
 * 5. Handles cold-start deep links safely without guessing internal attempt IDs.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, ScrollView, View, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, CreditCard, Hash, Activity, X } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useAppStore } from '../state/appStore';
import { queryKeys as teamQueryKeys } from '../state/queryClient';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { isOwnerRole, resetTeamAccessRefreshTracker } from '../utils/roles';

import {
  billingQueryKeys,
  fetchPaymentAttemptStatus,
  formatBillingApiErrorMessage,
  coordinateAutoVerification,
  getActiveCheckoutSession,
  clearActiveCheckoutSession,
  captureCheckoutSessionIdentity,
  isCheckoutSessionCurrent,
  isSuccessfulPaymentStatus,
  isReconciliationPaymentStatus,
  isTerminalPaymentStatus,
  shouldPollPayment,
  PaymentStatus,
} from '../services/billingApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { InfoRow } from '../components/ui/InfoRow';
import { StateScreen } from '../components/ui/StateScreen';

const POLLING_INTERVAL_MS = 2000;
const POLLING_TIMEOUT_SECONDS = 30;

export const CheckoutReturnScreen: React.FC = () => {
  const {
    user,
    activeTeam,
    routeTokens,
    navigateTo,
    switchTab,
    refreshUserProfileAndTeams,
    syncActiveTeamAccessState,
    sessionGeneration,
    getSessionIdentity,
  } = useAuth();
  const { theme } = useTheme();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const showToast = useAppStore((s) => s.showToast);

  const teamId = activeTeam?.teamId || '';
  const isOwner = isOwnerRole(activeTeam?.role);

  // Identify checkout reference from route tokens
  const returnReference = routeTokens.checkoutReference || null;

  // Retrieve matching active checkout session to resolve paymentAttemptId
  const activeSession = useMemo(() => {
    const session = getActiveCheckoutSession();
    if (!session) return null;
    if (returnReference && session.reference !== returnReference) {
      return null;
    }
    if (!isCheckoutSessionCurrent(session, getSessionIdentity(), teamId)) {
      return null;
    }
    return session;
  }, [returnReference, teamId, sessionGeneration, user?.id, getSessionIdentity]);

  const paymentAttemptId = activeSession?.paymentAttemptId || null;

  // Fresh values for post-await checks. Comparing effect-captured values to
  // themselves cannot detect a logout, account switch or team switch.
  const checkoutContextRef = useRef({
    teamId,
    userId: user?.id ?? null,
    paymentAttemptId,
    isOwner,
    sessionGeneration,
  });
  useEffect(() => {
    checkoutContextRef.current = {
      teamId,
      userId: user?.id ?? null,
      paymentAttemptId,
      isOwner,
      sessionGeneration,
    };
  }, [teamId, user?.id, paymentAttemptId, isOwner, sessionGeneration]);

  const isCheckoutContextCurrent = (
    captured: ReturnType<typeof captureCheckoutSessionIdentity> & {
      teamId: string;
      userId: string | null;
      paymentAttemptId: string | null;
      isOwner: boolean;
    }
  ): boolean => {
    const currentIdentity = getSessionIdentity();
    const current = checkoutContextRef.current;
    return (
      current.teamId === captured.teamId &&
      current.userId === captured.userId &&
      current.paymentAttemptId === captured.paymentAttemptId &&
      current.isOwner === captured.isOwner &&
      currentIdentity.generation === captured.generation &&
      (currentIdentity.userId ?? null) === captured.userId &&
      isCheckoutSessionCurrent(
        getActiveCheckoutSession(),
        currentIdentity,
        captured.teamId,
        captured.paymentAttemptId
      )
    );
  };

  const handleReturnToWorkspace = useCallback(() => {
    switchTab('schedule');
  }, [switchTab]);

  const handleGoToBilling = useCallback(() => {
    navigateTo('billing');
  }, [navigateTo]);

  // Handle Android hardware back button ONLY while CheckoutReturnScreen is focused (P0-1)
  useEffect(() => {
    if (!isFocused) return;
    const backAction = () => {
      handleGoToBilling();
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [isFocused, handleGoToBilling]);

  // ── Polling, Timeout & Manual Check State ──
  const [secondsElapsed, setSecondsElapsed] = useState<number>(0);
  const [isCheckingAgain, setIsCheckingAgain] = useState<boolean>(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);
  const checkingAgainRef = useRef<boolean>(false);
  const isTimedOut = secondsElapsed >= POLLING_TIMEOUT_SECONDS;
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasHandledSuccessRef = useRef<boolean>(false);

  // A new attempt, team or session starts a fresh bounded polling window and
  // a fresh success-side-effect cycle.
  useEffect(() => {
    setSecondsElapsed(0);
    hasHandledSuccessRef.current = false;
  }, [paymentAttemptId, teamId, sessionGeneration]);

  useEffect(() => {
    if (!paymentAttemptId || isTimedOut) {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    timerRef.current = setInterval(() => {
      setSecondsElapsed((prev) => prev + 1);
    }, 1000);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [paymentAttemptId, isTimedOut]);

  const isAuthoritativeSession = isCheckoutSessionCurrent(
    activeSession,
    getSessionIdentity(),
    teamId,
    paymentAttemptId
  );

  // ── Payment Status Query with Polling ──
  const paymentQuery = useQuery({
    queryKey: billingQueryKeys.paymentStatus(teamId, paymentAttemptId || ''),
    queryFn: async () => {
      if (!paymentAttemptId) {
        throw new Error(strings.billing.noAttemptForPolling);
      }
      const res = await fetchPaymentAttemptStatus(teamId, paymentAttemptId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || strings.billing.statusCheckFailed);
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner && paymentAttemptId && !isTimedOut && isAuthoritativeSession),
    refetchInterval: (query) =>
      shouldPollPayment(query.state.data?.status, isTimedOut) ? POLLING_INTERVAL_MS : false,
  });

  const paymentStatus: PaymentStatus = paymentQuery.data?.status || 'PENDING';
  const failureCode = paymentQuery.data?.failureCode || null;
  const isSuccessful = isSuccessfulPaymentStatus(paymentStatus);
  const isReconciliation = isReconciliationPaymentStatus(paymentStatus);
  const isTerminal = isTerminalPaymentStatus(paymentStatus);

  // Bounded attempt-scoped automatic verification on mount (provisional initiation target: 1.5s)
  useEffect(() => {
    if (!isAuthoritativeSession || !teamId || !paymentAttemptId || isTerminal) return;

    let isMounted = true;
    const captured = {
      ...captureCheckoutSessionIdentity(getSessionIdentity()),
      teamId,
      userId: user?.id ?? null,
      paymentAttemptId,
      isOwner,
    };

    const timer = setTimeout(async () => {
      if (!isMounted || !isCheckoutContextCurrent(captured)) return;
      try {
        const res = await coordinateAutoVerification(
          captured.teamId,
          captured.paymentAttemptId,
          getSessionIdentity()
        );
        if (!isMounted || !isCheckoutContextCurrent(captured)) return;
        if (res?.success && isSuccessfulPaymentStatus(res.data?.status)) {
          void paymentQuery.refetch();
        }
      } catch {
        // Silently caught; polling will pick up status
      }
    }, 1500);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [
    teamId,
    paymentAttemptId,
    isTerminal,
    user?.id,
    isOwner,
    sessionGeneration,
    isAuthoritativeSession,
    getSessionIdentity,
  ]);

  // Handle successful payment verification side-effects only for the session
  // and attempt that observed the authoritative success.
  useEffect(() => {
    if (!isSuccessful || hasHandledSuccessRef.current || !isAuthoritativeSession) return;
    const captured = {
      ...captureCheckoutSessionIdentity(getSessionIdentity()),
      teamId,
      userId: user?.id ?? null,
      paymentAttemptId,
      isOwner,
    };
    if (!isCheckoutContextCurrent(captured)) return;

    hasHandledSuccessRef.current = true;
    clearActiveCheckoutSession();

    // Immediately synchronize shared workspace entitlement & refetch all billing/team caches
    // (including inactive/backgrounded Schedule, Settings, and Billing queries) so no restart
    // or manual refresh is needed after verified payment.
    resetTeamAccessRefreshTracker(teamId);
    syncActiveTeamAccessState?.(teamId, 'ACTIVE');
    useAppStore.getState().clearDismissedSubscriptionBanner(teamId);

    void Promise.all([
      queryClient.invalidateQueries({
        queryKey: billingQueryKeys.subscription(teamId),
        refetchType: 'all',
      }),
      queryClient.invalidateQueries({
        queryKey: billingQueryKeys.pendingCheckout(teamId),
        refetchType: 'all',
      }),
      queryClient.invalidateQueries({
        queryKey: billingQueryKeys.ledger(teamId),
        refetchType: 'all',
      }),
      queryClient.invalidateQueries({
        queryKey: teamQueryKeys.teamDetails(teamId),
        refetchType: 'all',
      }),
      refreshUserProfileAndTeams(),
    ]);
  }, [
    isSuccessful,
    isAuthoritativeSession,
    queryClient,
    teamId,
    user?.id,
    paymentAttemptId,
    isOwner,
    sessionGeneration,
    refreshUserProfileAndTeams,
    syncActiveTeamAccessState,
    getSessionIdentity,
  ]);

  // Clean up session if terminal failure. Reconciliation holds keep the
  // session so Check again can continue observing the server state.
  useEffect(() => {
    if (
      (paymentStatus === 'FAILED' || paymentStatus === 'ABANDONED') &&
      isAuthoritativeSession
    ) {
      clearActiveCheckoutSession();
    }
  }, [paymentStatus, isAuthoritativeSession]);

  const handleTryAgain = () => {
    navigateTo('plan_picker');
  };

  // Restart status check and invoke server-to-server reconciliation without
  // creating a second verification flight or duplicate payment.
  const handleCheckAgain = async () => {
    if (checkingAgainRef.current) return;
    // Reconciliation holds stop automatic polling but remain manually checkable.
    if (
      isSuccessful ||
      paymentStatus === 'FAILED' ||
      paymentStatus === 'ABANDONED' ||
      !paymentAttemptId ||
      !isAuthoritativeSession
    ) return;
    const captured = {
      ...captureCheckoutSessionIdentity(getSessionIdentity()),
      teamId,
      userId: user?.id ?? null,
      paymentAttemptId,
      isOwner,
    };
    if (!isCheckoutContextCurrent(captured)) return;

    checkingAgainRef.current = true;
    setIsCheckingAgain(true);
    setCheckFeedback(null);
    setSecondsElapsed(0);
    try {
      const res = await coordinateAutoVerification(
        captured.teamId,
        captured.paymentAttemptId,
        getSessionIdentity()
      );
      if (!isCheckoutContextCurrent(captured)) return;

      if (res === null) {
        await paymentQuery.refetch();
        if (!isCheckoutContextCurrent(captured)) return;
        const msg = strings.billing.verificationPendingToast;
        setCheckFeedback(msg);
        showToast({ type: 'info', message: msg });
        return;
      }

      if (res.success) {
        await paymentQuery.refetch();
        if (!isCheckoutContextCurrent(captured)) return;
        const verifiedStatus = res.data?.status;
        if (verifiedStatus && isSuccessfulPaymentStatus(verifiedStatus)) {
          showToast({
            type: 'success',
            message: strings.billing.verificationSuccessToast,
          });
        } else {
          const statusMsg = res.data?.message || strings.billing.verificationPendingToast;
          setCheckFeedback(statusMsg);
          showToast({ type: 'info', message: statusMsg });
        }
      } else {
        const errMsg = formatBillingApiErrorMessage(res.error);
        setCheckFeedback(errMsg);
        showToast({ type: 'error', message: errMsg });
      }
    } catch (err) {
      if (!isCheckoutContextCurrent(captured)) return;
      const errMsg = formatBillingApiErrorMessage(err);
      setCheckFeedback(errMsg);
      showToast({ type: 'error', message: errMsg });
    } finally {
      checkingAgainRef.current = false;
      setIsCheckingAgain(false);
    }
  };

  const reference = returnReference || activeSession?.reference || null;
  const details = (statusText: string | null) =>
    reference || statusText ? (
      <Card variant="outlined" radius="group" style={styles.details}>
        {reference ? (
          <InfoRow
            icon={Hash}
            label={strings.billing.referenceLabel}
            value={reference}
            valueStyle={styles.tabularNums}
            showDivider={Boolean(statusText)}
          />
        ) : null}
        {statusText ? <InfoRow icon={Activity} label={strings.billing.statusRowLabel} value={statusText} /> : null}
      </Card>
    ) : null;

  let content: React.ReactNode;
  if (!paymentAttemptId) {
    content = (
      <StateScreen
        tone="blue"
        icon={CreditCard}
        badge="ring"
        title={strings.billing.coldStartDeepLinkTitle}
        body={strings.billing.coldStartDeepLinkDesc}
        primaryAction={{ label: strings.billing.checkBillingStatus, onPress: handleGoToBilling }}
        secondaryAction={{ label: strings.billing.returnToWorkspace, onPress: handleReturnToWorkspace, variant: 'ghost' }}
      >
        {details(null)}
      </StateScreen>
    );
  } else if (isSuccessful) {
    content = (
      <StateScreen
        tone="green"
        icon={Check}
        badge="solid"
        title={strings.billing.paymentVerifiedTitle}
        body={strings.billing.paymentVerifiedDesc}
        primaryAction={{ label: strings.billing.checkBillingStatus, onPress: handleGoToBilling }}
        secondaryAction={{ label: strings.billing.returnToWorkspace, onPress: handleReturnToWorkspace, variant: 'ghost' }}
      >
        {details(strings.billing.paymentStatusLabel[paymentStatus] || strings.billing.paymentStatusLabel.SUCCESSFUL)}
      </StateScreen>
    );
  } else if (paymentStatus === 'FAILED' || paymentStatus === 'ABANDONED') {
    content = (
      <StateScreen
        tone="red"
        icon={X}
        badge="solid"
        role="alert"
        title={strings.billing.paymentFailedTitle}
        body={
          failureCode
            ? strings.billing.providerResponse(failureCode, strings.billing.paymentFailedDesc)
            : strings.billing.paymentFailedDesc
        }
        primaryAction={{ label: strings.billing.tryAgainAction, onPress: handleTryAgain }}
        secondaryAction={{ label: strings.billing.returnToWorkspace, onPress: handleReturnToWorkspace, variant: 'ghost' }}
      >
        {details(strings.billing.paymentStatusLabel[paymentStatus])}
      </StateScreen>
    );
  } else if (isReconciliation) {
    content = (
      <StateScreen
        tone="amber"
        icon={Clock}
        badge="solid"
        title={strings.billing.paymentStatusLabel[paymentStatus]}
        body={strings.billing.pendingHint}
        hint={checkFeedback || strings.billing.reconciliationCheckHint}
        hintStyle="tint"
        primaryAction={{
          label: isCheckingAgain ? strings.billing.checkingAction : strings.billing.checkAgainAction,
          onPress: handleCheckAgain,
          isLoading: isCheckingAgain,
          isDisabled: isCheckingAgain,
          accessibilityHint: strings.billing.reconciliationCheckHint,
        }}
        secondaryAction={{ label: strings.billing.checkBillingStatus, onPress: handleGoToBilling, variant: 'ghost' }}
      >
        {details(strings.billing.paymentStatusLabel[paymentStatus])}
      </StateScreen>
    );
  } else if (isTimedOut) {
    content = (
      <StateScreen
        tone="amber"
        icon={Clock}
        badge="solid"
        title={strings.billing.paymentTimeoutTitle}
        body={strings.billing.paymentTimeoutDesc}
        hint={checkFeedback || strings.billing.pendingHint}
        hintStyle="tint"
        primaryAction={{
          label: isCheckingAgain ? strings.billing.checkingAction : strings.billing.checkAgainAction,
          onPress: handleCheckAgain,
          isLoading: isCheckingAgain,
          isDisabled: isCheckingAgain,
          accessibilityHint: strings.billing.checkAgainHint,
        }}
        secondaryAction={{ label: strings.billing.checkBillingStatus, onPress: handleGoToBilling, variant: 'ghost' }}
      >
        {details(strings.billing.paymentStatusLabel[paymentStatus] || strings.billing.paymentStatusLabel.PENDING)}
      </StateScreen>
    );
  } else {
    content = (
      <StateScreen
        tone="green"
        badge="spinner"
        title={strings.billing.verifyingTitle}
        body={strings.billing.verifyingDesc}
        hint={strings.billing.checkingStatus(secondsElapsed)}
      />
    );
  }

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.checkoutReturnTitle}
        subtitle={activeTeam?.teamName || strings.team.rosterSubtitleFallback}
        onBack={handleGoToBilling}
        backLabel={strings.billing.screenTitle.toLowerCase()}
      />
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.inner}>{content}</View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[4],
    paddingBottom: spacing[8],
  },
  inner: {
    flex: 1,
  },
  details: {
    width: '100%',
    paddingVertical: spacing[1],
    paddingHorizontal: spacing[4],
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
