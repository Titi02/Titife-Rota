/**
 * Rota Mobile — CheckoutReturnScreen (Phase P9)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.10 & Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 *
 * Financial Integrity Invariants:
 * 1. Never treats client redirect or URL params as proof of successful payment.
 * 2. Never activates subscription locally; backend verification is mandatory.
 * 3. Polls GET /v1/teams/:teamId/payments/:paymentAttemptId until terminal state.
 * 4. Stops polling immediately upon terminal state (SUCCESSFUL, FAILED, ABANDONED)
 *    or after a 30-second timeout.
 * 5. Handles cold-start deep links safely without guessing internal attempt IDs.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  RotateCw,
  ArrowRight,
  ShieldCheck,
  CreditCard,
} from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { isOwnerRole } from '../utils/roles';

import {
  billingQueryKeys,
  fetchPaymentAttemptStatus,
  getActiveCheckoutSession,
  clearActiveCheckoutSession,
  PaymentStatus,
} from '../services/billingApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';

const POLLING_INTERVAL_MS = 2000;
const POLLING_TIMEOUT_SECONDS = 30;

export const CheckoutReturnScreen: React.FC = () => {
  const {
    activeTeam,
    routeTokens,
    navigateTo,
    switchTab,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { theme } = useTheme();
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
    return session;
  }, [returnReference]);

  const paymentAttemptId = activeSession?.paymentAttemptId || null;

  // ── Polling & Timeout State ──
  const [secondsElapsed, setSecondsElapsed] = useState<number>(0);
  const isTimedOut = secondsElapsed >= POLLING_TIMEOUT_SECONDS;
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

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

  // ── Payment Status Query with Polling ──
  const paymentQuery = useQuery({
    queryKey: billingQueryKeys.paymentStatus(teamId, paymentAttemptId || ''),
    queryFn: async () => {
      if (!paymentAttemptId) {
        throw new Error('No payment attempt ID available for polling.');
      }
      const res = await fetchPaymentAttemptStatus(teamId, paymentAttemptId);
      if (!res.success || !res.data) {
        throw new Error(res.error?.message || 'Unable to check payment verification status.');
      }
      return res.data;
    },
    enabled: Boolean(teamId && isOwner && paymentAttemptId && !isTimedOut),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'SUCCESSFUL' || status === 'FAILED' || status === 'ABANDONED') {
        return false; // Stop polling on terminal status
      }
      if (isTimedOut) {
        return false; // Stop polling on timeout
      }
      return POLLING_INTERVAL_MS;
    },
  });

  const paymentStatus: PaymentStatus = paymentQuery.data?.status || 'PENDING';
  const failureCode = paymentQuery.data?.failureCode || null;

  // Handle successful payment verification side-effects
  const hasHandledSuccessRef = useRef<boolean>(false);
  useEffect(() => {
    if (paymentStatus === 'SUCCESSFUL' && !hasHandledSuccessRef.current) {
      hasHandledSuccessRef.current = true;
      clearActiveCheckoutSession();

      // Invalidate subscription, team details, and auth cache
      void queryClient.invalidateQueries({
        queryKey: billingQueryKeys.subscription(teamId),
      });
      void refreshUserProfileAndTeams();
    }
  }, [paymentStatus, queryClient, teamId, refreshUserProfileAndTeams]);

  // Clean up session if terminal failure
  useEffect(() => {
    if (paymentStatus === 'FAILED' || paymentStatus === 'ABANDONED') {
      clearActiveCheckoutSession();
    }
  }, [paymentStatus]);

  const handleReturnToWorkspace = () => {
    switchTab('schedule');
  };

  const handleGoToBilling = () => {
    navigateTo('billing');
  };

  const handleTryAgain = () => {
    navigateTo('plan_picker');
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.billing.checkoutReturnTitle}
        subtitle={activeTeam?.teamName || 'Workspace'}
        onBack={handleGoToBilling}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Scenario 1: Cold-start deep link (reference present, but no local paymentAttemptId) ── */}
        {!paymentAttemptId && (
          <Card variant="elevated" style={styles.cardContainer}>
            <View style={styles.iconCircleWrap}>
              <View
                style={[
                  styles.iconCircle,
                  { backgroundColor: theme.surface.inset },
                ]}
              >
                <CreditCard size={32} color={theme.brand.accent} strokeWidth={2} />
              </View>
            </View>

            <Text style={[styles.titleText, { color: theme.text.primary }]}>
              {strings.billing.coldStartDeepLinkTitle}
            </Text>

            <Text style={[styles.descriptionText, { color: theme.text.secondary }]}>
              {strings.billing.coldStartDeepLinkDesc}
            </Text>

            {Boolean(returnReference) && (
              <View
                style={[
                  styles.referenceBox,
                  {
                    backgroundColor: theme.surface.inset,
                    borderColor: theme.border.subtle,
                  },
                ]}
              >
                <Text style={[styles.referenceLabel, { color: theme.text.muted }]}>
                  Transaction Reference
                </Text>
                <Text
                  style={[
                    styles.referenceValue,
                    styles.tabularNums,
                    { color: theme.text.primary },
                  ]}
                >
                  {returnReference}
                </Text>
              </View>
            )}

            <View style={styles.actionRow}>
              <Button
                accessibilityLabel={strings.billing.checkBillingStatus}
                label={strings.billing.checkBillingStatus}
                variant="primary"
                size="lg"
                leftIcon={<ShieldCheck size={18} color={theme.action.primaryText} strokeWidth={2} />}
                onPress={handleGoToBilling}
              />
              <Button
                accessibilityLabel={strings.billing.returnToWorkspace}
                label={strings.billing.returnToWorkspace}
                variant="outline"
                size="md"
                onPress={handleReturnToWorkspace}
              />
            </View>
          </Card>
        )}

        {/* ── Scenario 2: Active payment attempt identified ── */}
        {Boolean(paymentAttemptId) && (
          <>
            {/* Sub-scenario 2A: SUCCESSFUL verification */}
            {paymentStatus === 'SUCCESSFUL' && (
              <Card variant="elevated" style={styles.cardContainer}>
                <View style={styles.iconCircleWrap}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: theme.semantic.success.bg },
                    ]}
                  >
                    <CheckCircle2
                      size={40}
                      color={theme.semantic.success.text}
                      strokeWidth={2.5}
                    />
                  </View>
                </View>

                <StatusBadge label="Payment Verified" variant="success" size="md" />

                <Text style={[styles.titleText, { color: theme.text.primary }]}>
                  {strings.billing.paymentVerifiedTitle}
                </Text>

                <Text style={[styles.descriptionText, { color: theme.text.secondary }]}>
                  {strings.billing.paymentVerifiedDesc}
                </Text>

                <View style={styles.actionRow}>
                  <Button
                    accessibilityLabel={strings.billing.returnToWorkspace}
                    label={strings.billing.returnToWorkspace}
                    variant="primary"
                    size="lg"
                    rightIcon={<ArrowRight size={18} color={theme.action.primaryText} strokeWidth={2} />}
                    onPress={handleReturnToWorkspace}
                  />
                  <Button
                    accessibilityLabel={strings.billing.checkBillingStatus}
                    label={strings.billing.checkBillingStatus}
                    variant="outline"
                    size="md"
                    onPress={handleGoToBilling}
                  />
                </View>
              </Card>
            )}

            {/* Sub-scenario 2B: FAILED or ABANDONED */}
            {(paymentStatus === 'FAILED' || paymentStatus === 'ABANDONED') && (
              <Card variant="elevated" style={styles.cardContainer}>
                <View style={styles.iconCircleWrap}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: theme.semantic.error.bg },
                    ]}
                  >
                    <XCircle
                      size={40}
                      color={theme.semantic.error.text}
                      strokeWidth={2.5}
                    />
                  </View>
                </View>

                <StatusBadge
                  label={paymentStatus === 'ABANDONED' ? 'Canceled' : 'Declined'}
                  variant="error"
                  size="md"
                />

                <Text style={[styles.titleText, { color: theme.text.primary }]}>
                  {strings.billing.paymentFailedTitle}
                </Text>

                <Text style={[styles.descriptionText, { color: theme.text.secondary }]}>
                  {failureCode
                    ? `Provider response: ${failureCode}. ${strings.billing.paymentFailedDesc}`
                    : strings.billing.paymentFailedDesc}
                </Text>

                <View style={styles.actionRow}>
                  <Button
                    accessibilityLabel={strings.billing.tryAgainAction}
                    label={strings.billing.tryAgainAction}
                    variant="primary"
                    size="lg"
                    leftIcon={<RotateCw size={18} color={theme.action.primaryText} strokeWidth={2} />}
                    onPress={handleTryAgain}
                  />
                  <Button
                    accessibilityLabel={strings.billing.returnToWorkspace}
                    label={strings.billing.returnToWorkspace}
                    variant="outline"
                    size="md"
                    onPress={handleReturnToWorkspace}
                  />
                </View>
              </Card>
            )}

            {/* Sub-scenario 2C: Polling Timeout (>= 30s still PENDING) */}
            {paymentStatus === 'PENDING' && isTimedOut && (
              <Card variant="elevated" style={styles.cardContainer}>
                <View style={styles.iconCircleWrap}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: theme.semantic.warning.bg },
                    ]}
                  >
                    <Clock
                      size={40}
                      color={theme.semantic.warning.text}
                      strokeWidth={2.5}
                    />
                  </View>
                </View>

                <StatusBadge label="Pending Provider Confirmation" variant="warning" size="md" />

                <Text style={[styles.titleText, { color: theme.text.primary }]}>
                  {strings.billing.paymentTimeoutTitle}
                </Text>

                <Text style={[styles.descriptionText, { color: theme.text.secondary }]}>
                  {strings.billing.paymentTimeoutDesc}
                </Text>

                <View style={styles.actionRow}>
                  <Button
                    accessibilityLabel={strings.billing.checkBillingStatus}
                    label={strings.billing.checkBillingStatus}
                    variant="primary"
                    size="lg"
                    leftIcon={<ShieldCheck size={18} color={theme.action.primaryText} strokeWidth={2} />}
                    onPress={handleGoToBilling}
                  />
                  <Button
                    accessibilityLabel={strings.billing.returnToWorkspace}
                    label={strings.billing.returnToWorkspace}
                    variant="outline"
                    size="md"
                    onPress={handleReturnToWorkspace}
                  />
                </View>
              </Card>
            )}

            {/* Sub-scenario 2D: Actively Polling (PENDING, < 30s) */}
            {paymentStatus === 'PENDING' && !isTimedOut && (
              <Card variant="elevated" style={styles.cardContainer}>
                <View style={styles.iconCircleWrap}>
                  <ActivityIndicator size="large" color={theme.brand.accent} />
                </View>

                <Text style={[styles.titleText, { color: theme.text.primary }]}>
                  {strings.billing.verifyingTitle}
                </Text>

                <Text style={[styles.descriptionText, { color: theme.text.secondary }]}>
                  {strings.billing.verifyingDesc}
                </Text>

                <View style={styles.timerWrap}>
                  <Text
                    style={[
                      styles.timerText,
                      styles.tabularNums,
                      { color: theme.text.muted },
                    ]}
                  >
                    Checking verification status... ({secondsElapsed}s)
                  </Text>
                </View>
              </Card>
            )}
          </>
        )}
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
    paddingHorizontal: spacing[4],
    paddingTop: spacing[6],
    paddingBottom: spacing[8],
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    width: '100%',
  },
  cardContainer: {
    padding: spacing[6],
    borderRadius: radii.xl,
    alignItems: 'center',
    gap: spacing[3],
  },
  iconCircleWrap: {
    marginBottom: spacing[1],
  },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: {
    ...typography.title1,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing[1],
  },
  descriptionText: {
    ...typography.body,
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 480,
  },
  referenceBox: {
    width: '100%',
    padding: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    marginTop: spacing[2],
    alignItems: 'center',
    gap: 2,
  },
  referenceLabel: {
    ...typography.caption,
  },
  referenceValue: {
    ...typography.meta,
    fontWeight: '600',
  },
  timerWrap: {
    marginTop: spacing[3],
  },
  timerText: {
    ...typography.meta,
  },
  actionRow: {
    width: '100%',
    marginTop: spacing[4],
    gap: spacing[3],
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
