/**
 * Rota Mobile — ActivityScreen (Stage ACT-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-054 to FR-068) & Section 12
 * Design System: docs/ROTA_DESIGN_SYSTEM.md & .agents/skills/rota-screen-design/SKILL.md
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
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, RefreshCw } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useAppForegroundEffect, useNetworkStatus } from '../hooks/useNetworkStatus';
import { queryKeys } from '../state/queryClient';
import {
  ActivityItem,
  deduplicateActivityItems,
  fetchActivityFeed,
  formatActivityApiErrorMessage,
} from '../services/activityApi';
import { isOwnerRole } from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { MAX_CONTENT_WIDTH, radii, spacing } from '../theme/spacing';
import { ActivityItemCard } from '../components/ui/ActivityItemCard';
import { EmptyState } from '../components/ui/EmptyState';
import { ListSkeleton } from '../components/ui/ListSkeleton';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { RestrictedBanner } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';

export const ActivityScreen: React.FC = () => {
  const { theme } = useTheme();
  const { activeTeam, navigateTo } = useAuth();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();

  const teamId = activeTeam?.teamId ?? '';
  const isOwner = isOwnerRole(activeTeam?.role);
  const effectiveAccessState = activeTeam?.accessState ?? 'ACTIVE';
  const hasTopShellBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const userTimeZone = useMemo(() => {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }, []);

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
      await refetch();
    } finally {
      setIsManualRefreshing(false);
    }
  }, [isOffline, queryClient, refetch, teamId]);

  useAppForegroundEffect(() => {
    if (!isOffline && teamId) {
      void refetch();
    }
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

  const renderActivityItem = useCallback(
    ({ item }: { item: ActivityItem }) => {
      return <ActivityItemCard item={item} timeZone={userTimeZone} />;
    },
    [userTimeZone]
  );

  const renderEmptyComponent = useCallback(() => {
    if (isLoading && activityItems.length === 0) {
      return <ListSkeleton count={4} variant="activity" />;
    }

    if (isError && activityItems.length === 0) {
      return (
        <EmptyState
          icon={<Clock size={28} color={theme.brand.accent} strokeWidth={2} />}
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
        icon={<Clock size={28} color={theme.brand.accent} strokeWidth={2} />}
        title={strings.activity.emptyTitle}
        message={strings.activity.emptyMessage}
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
    theme.brand.accent,
  ]);

  const renderFooterComponent = useCallback(() => {
    if (isFetchingNextPage) {
      return (
        <View style={styles.footerContainer}>
          <ActivityIndicator size="small" color={theme.brand.accent} />
          <Text style={[styles.footerText, { color: theme.text.secondary }]}>
            {strings.activity.loadingMore}
          </Text>
        </View>
      );
    }

    if (isError && activityItems.length > 0) {
      return (
        <Pressable
          style={[styles.footerRetryButton, { borderColor: theme.border.subtle }]}
          onPress={() => void fetchNextPage()}
          accessibilityRole="button"
          accessibilityLabel={strings.activity.loadMoreError}
        >
          <RefreshCw size={16} color={theme.brand.accent} />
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
            style={[styles.caughtUpText, { color: theme.text.secondary }]}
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
    theme.brand.accent,
    theme.border.subtle,
    theme.text.primary,
    theme.text.secondary,
  ]);

  const listHeaderElement = useMemo(() => {
    return (
      <View style={styles.headerBlock}>
        {isOffline && (
          <View style={styles.bannerSpacing}>
            <OfflineBanner />
          </View>
        )}
        {!hasTopShellBanner && effectiveAccessState !== 'ACTIVE' ? (
          <RestrictedBanner
            type={effectiveAccessState === 'RESTRICTED' ? 'restricted' : 'grace'}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
            style={styles.bannerSpacing}
          />
        ) : null}
      </View>
    );
  }, [effectiveAccessState, hasTopShellBanner, isOffline, isOwner, navigateTo]);

  return (
    <SafeAreaView
      edges={hasTopShellBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.activity.screenTitle}
        subtitle={`${activeTeam?.teamName || 'Workspace'} (${activeTeam?.role || 'Staff'})`}
      />

      <View style={styles.listContainer}>
        <FlashList
          data={activityItems}
          keyExtractor={(item) => item.id}
          renderItem={renderActivityItem}
          ListHeaderComponent={listHeaderElement}
          ListEmptyComponent={renderEmptyComponent}
          ListFooterComponent={renderFooterComponent}
          contentContainerStyle={styles.listContent}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          refreshControl={
            <RefreshControl
              refreshing={isManualRefreshing || isRefetching}
              onRefresh={handlePullToRefresh}
              tintColor={theme.brand.accent}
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
    padding: spacing[4],
    paddingBottom: spacing[8],
  },
  headerBlock: {
    marginBottom: spacing[2],
  },
  bannerSpacing: {
    marginBottom: spacing[3],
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
    borderRadius: radii.md,
    borderWidth: 1,
  },
  footerErrorText: {
    ...typography.bodyMedium,
  },
});
