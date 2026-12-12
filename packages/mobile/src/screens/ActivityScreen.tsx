/**
 * Rota Mobile, ActivityScreen (redesign: design-reference Activity)
 * Title, filter chips (All, My activity, Shifts, Swaps) applied to the loaded feed, and the feed
 * grouped under Today, Yesterday and dated headers. Swap events open the swap and shift events open
 * the shift (deleted shifts are not tappable). Paging, dedupe, refresh, offline and billing
 * banners are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-054 to FR-068) & Section 12
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFloatingTabBarInset } from '../components/ui/BottomTabBar';
import { useIsFocused } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { History, RefreshCw } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { queryKeys } from '../state/queryClient';
import {
  ActivityItem,
  deduplicateActivityItems,
  fetchActivityFeed,
  formatActivityApiErrorMessage,
} from '../services/activityApi';
import { isOwnerRole, accessStateToBannerStatus } from '../utils/roles';
import { formatDateKeyInTimeZone } from '../utils/dateUtils';
import { getCachedDateTimeFormat } from '../utils/dateFormatCache';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, layout, radii, spacing } from '../theme/spacing';
import { ActivityItemCard } from '../components/ui/ActivityItemCard';
import { EmptyState } from '../components/ui/EmptyState';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';

type ActivityFilter = 'all' | 'mine' | 'shifts' | 'swaps';

type ActivityRow =
  | { kind: 'header'; id: string; label: string }
  | { kind: 'item'; id: string; item: ActivityItem };

const FILTERS: Array<{ value: ActivityFilter; label: string }> = [
  { value: 'all', label: strings.activity.filterAll },
  { value: 'mine', label: strings.activity.filterMine },
  { value: 'shifts', label: strings.activity.filterShifts },
  { value: 'swaps', label: strings.activity.filterSwaps },
];

function dayKey(iso: string, timeZone: string): string {
  return formatDateKeyInTimeZone(iso, timeZone);
}

function dayLabel(iso: string, timeZone: string): string {
  const key = dayKey(iso, timeZone);
  const today = formatDateKeyInTimeZone(new Date(), timeZone);
  const yesterday = formatDateKeyInTimeZone(new Date(Date.now() - 86400000), timeZone);
  if (key === today) return strings.activity.today;
  if (key === yesterday) return strings.activity.yesterday;
  try {
    return getCachedDateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone }).format(new Date(iso));
  } catch {
    return key;
  }
}

export const ActivityScreen: React.FC = () => {
  const tabBarInset = useFloatingTabBarInset();
  const { theme } = useTheme();
  const {
    activeTeam,
    navigateTo,
    navigateToShiftById,
    navigateToSwap,
    user,
    userTimeZone: authUserTimeZone,
  } = useAuth();
  const { isOffline } = useNetworkStatus();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const { effectiveRole, teamDetailsQuery } = useTeamWriteAccess();

  const teamId = activeTeam?.teamId ?? '';
  const isOwner = isOwnerRole(effectiveRole);
  const effectiveAccessState = teamDetailsQuery.data?.accessState ?? activeTeam?.accessState;
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<ActivityFilter>('all');

  // P2-7: Respect the user's configured workspace/profile timezone consistently
  const userTimeZone = authUserTimeZone || 'UTC';

  // TanStack Query Infinite Query for Activity Feed (FR-055..FR-068)
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
  } = useInfiniteQuery({
    queryKey: queryKeys.activity(teamId),
    queryFn: async ({ pageParam }) => {
      if (!teamId) {
        throw new Error('No active workspace selected.');
      }
      const res = await fetchActivityFeed(teamId, { cursor: pageParam });
      if (!res.success || !res.data) {
        throw res.error ?? new Error(strings.activity.loadErrorMessage);
      }
      return res.data;
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined),
    enabled: Boolean(teamId),
  });

  // Pull-to-refresh resets cache to first page and refetches (PRD Section 5.5 Item 48)
  const handlePullToRefresh = useCallback(async () => {
    if (isOffline || !teamId) return;
    setIsManualRefreshing(true);
    try {
      await queryClient.resetQueries({ queryKey: queryKeys.activity(teamId) });
      await Promise.all([refetch(), teamDetailsQuery.refetch()]);
    } finally {
      setIsManualRefreshing(false);
    }
  }, [isOffline, queryClient, refetch, teamDetailsQuery, teamId]);

  const handleForegroundRefresh = useCallback(() => {
    if (!isOffline && teamId) {
      void Promise.all([refetch(), teamDetailsQuery.refetch()]);
    }
  }, [isOffline, refetch, teamDetailsQuery, teamId]);

  useAppForegroundEffect(
    handleForegroundRefresh,
    useMemo(() => ({ scope: teamId ? `team:${teamId}:activity` : undefined, enabled: isFocused }), [teamId, isFocused])
  );

  useFocusRefetch(handleForegroundRefresh, {
    enabled: Boolean(teamId),
    isOffline,
    refetchIntervalMs: 60_000,
  });

  // Merge and deduplicate activity records across paginated chunks (PRD Section 5.5 Item 47)
  const activityItems = useMemo(() => {
    const rawItems = data?.pages.flatMap((page) => page.items) ?? [];
    return deduplicateActivityItems(rawItems);
  }, [data]);

  // Duplicate-request guarded onEndReached (PRD Section 5.5 Item 44)
  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) {
      void fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage]);

  // Presentation only: filter the loaded feed and group it under day headers.
  const rows = useMemo<ActivityRow[]>(() => {
    const filtered = activityItems.filter((item) => {
      if (activeFilter === 'mine') return item.actor.userId === user?.id;
      if (activeFilter === 'shifts') return item.type.startsWith('SHIFT_');
      if (activeFilter === 'swaps') return item.type.startsWith('SWAP_');
      return true;
    });
    const out: ActivityRow[] = [];
    let lastKey = '';
    filtered.forEach((item) => {
      const key = dayKey(item.createdAt, userTimeZone);
      if (key !== lastKey) {
        out.push({ kind: 'header', id: `header-${key}`, label: dayLabel(item.createdAt, userTimeZone) });
        lastKey = key;
      }
      out.push({ kind: 'item', id: item.id, item });
    });
    return out;
  }, [activityItems, activeFilter, user?.id, userTimeZone]);

  const renderActivityItem = useCallback(
    ({ item: row }: { item: ActivityRow }) => {
      if (row.kind === 'header') {
        return (
          <Text accessibilityRole="header" style={[styles.dayHeader, { color: theme.text.muted }]}>
            {row.label}
          </Text>
        );
      }
      const event = row.item;
      if (event.swapRequestId) {
        const swapId = event.swapRequestId;
        return (
          <ActivityItemCard
            item={event}
            timeZone={userTimeZone}
            onPress={() => navigateToSwap(swapId, { teamId: event.teamId })}
            accessibilityHint={strings.activity.openSwapHint}
          />
        );
      }
      if (event.shiftId && event.type !== 'SHIFT_DELETED') {
        const shiftId = event.shiftId;
        return (
          <ActivityItemCard
            item={event}
            timeZone={userTimeZone}
            onPress={() => navigateToShiftById(shiftId, { teamId: event.teamId })}
            accessibilityHint={strings.activity.openShiftHint}
          />
        );
      }
      return <ActivityItemCard item={event} timeZone={userTimeZone} />;
    },
    [navigateToShiftById, navigateToSwap, theme.text.muted, userTimeZone]
  );

  const renderEmptyComponent = useCallback(() => {
    if (isLoading && activityItems.length === 0) {
      return <ListSkeleton count={4} variant="activity" />;
    }

    if (isError && activityItems.length === 0) {
      return (
        <EmptyState
          iconComponent={History}
          tone="red"
          title={strings.activity.loadErrorTitle}
          message={formatActivityApiErrorMessage(error)}
          actionLabel={strings.common.retry}
          actionVariant="primary"
          onAction={() => void refetch()}
        />
      );
    }

    return (
      <EmptyState
        iconComponent={History}
        tone="green"
        title={strings.activity.emptyTitle}
        message={activityItems.length > 0 ? strings.activity.emptyFiltered : strings.activity.emptyMessage}
        actionLabel={strings.common.retry}
        actionVariant="outline"
        onAction={() => void refetch()}
      />
    );
  }, [
    activityItems.length,
    error,
    isError,
    isLoading,
    refetch,
  ]);

  const renderFooterComponent = useCallback(() => {
    if (isFetchingNextPage) {
      return (
        <View style={styles.footerContainer}>
          <ActivityIndicator size="small" color={theme.brand.bright} />
          <Text style={[styles.footerText, { color: theme.text.secondary }]}>
            {strings.activity.loadingMore}
          </Text>
        </View>
      );
    }

    if (isError && activityItems.length > 0) {
      return (
        <Pressable
          style={[styles.footerRetryButton, { backgroundColor: theme.surface.card, borderColor: theme.border.field }]}
          onPress={() => void fetchNextPage()}
          accessibilityRole="button"
          accessibilityLabel={strings.activity.loadMoreError}
        >
          <RefreshCw size={16} color={theme.action.link} />
          <Text style={[styles.footerErrorText, { color: theme.text.primary }]}>
            {strings.activity.loadMoreError}
          </Text>
        </Pressable>
      );
    }

    if (!hasNextPage && activityItems.length > 0) {
      return (
        <View style={styles.footerContainer}>
          <Text
            style={[styles.caughtUpText, { color: theme.text.muted }]}
            accessibilityRole="text"
          >
            {strings.activity.caughtUp}
          </Text>
        </View>
      );
    }

    return null;
  }, [
    activityItems.length,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    theme.action.link,
    theme.border.field,
    theme.brand.bright,
    theme.surface.card,
    theme.text.muted,
    theme.text.primary,
    theme.text.secondary,
  ]);

  const listHeaderElement = useMemo(() => {
    return (
      <View style={styles.headerBlock}>
        <ScreenHeader
          title={strings.activity.screenTitle}
          subtitle={strings.activity.screenSubtitle}
          style={styles.flushHeader}
        />
        {isOffline ? <OfflineBanner style={styles.flush} /> : null}
        {!hasTopShellBanner && effectiveAccessState !== 'ACTIVE' ? (
          <RestrictedBanner
            type={toRestrictedBannerType(effectiveAccessState)}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
            style={styles.flush}
          />
        ) : null}
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={strings.activity.filterLabel}>
          {FILTERS.map((option) => {
            const selected = activeFilter === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => setActiveFilter(option.value)}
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
      </View>
    );
  }, [activeFilter, effectiveAccessState, hasTopShellBanner, isOffline, isOwner, navigateTo, theme]);

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <View style={styles.listContainer}>
        <FlashList
          data={rows}
          keyExtractor={(row) => row.id}
          getItemType={(row) => row.kind}
          extraData={`${activeFilter}:${theme.mode}`}
          renderItem={renderActivityItem}
          ListHeaderComponent={listHeaderElement}
          ListEmptyComponent={renderEmptyComponent}
          ListFooterComponent={renderFooterComponent}
          contentContainerStyle={{ ...styles.listContent, paddingBottom: tabBarInset }}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing || isRefetching}
              onRefresh={handlePullToRefresh}
              tintColor={theme.brand.bright}
            />
          }
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  listContainer: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContent: {
    paddingHorizontal: layout.screenPadding,
  },
  headerBlock: {
    gap: spacing[4],
    marginBottom: spacing[2],
  },
  flushHeader: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  flush: {
    marginBottom: 0,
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
  dayHeader: {
    ...typography.sectionLabel,
    marginTop: spacing[3],
    marginBottom: spacing[2],
  },
  footerContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing[4],
    gap: spacing[2],
  },
  footerText: {
    ...typography.meta,
  },
  caughtUpText: {
    ...typography.meta,
    textAlign: 'center',
  },
  footerRetryButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
    marginVertical: spacing[2],
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  footerErrorText: {
    ...typography.bodyMedium,
  },
});
