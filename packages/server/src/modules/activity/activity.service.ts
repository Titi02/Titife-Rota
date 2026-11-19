import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { ActivityCache, defaultActivityCache, resolveActivityCache } from './activity.cache.js';
import {
  ActivityFeedResponse,
  ActivityItem,
  decodeCursor,
  encodeCursor,
} from './activity.schemas.js';

export interface ActivityServiceDependencies {
  cache?: ActivityCache;
}

export class ActivityService {
  private readonly cache: ActivityCache;

  constructor(deps?: ActivityServiceDependencies) {
    this.cache = deps?.cache ?? resolveActivityCache();
  }

  /**
   * Retrieves paginated activity feed for a team.
   * PRD Section 5.5:
   * - Sorted by createdAt DESC, id DESC.
   * - Cursor based on (createdAt, id) with tie-breaking on id.
   * - Limit defaults to 20, max 50.
   * - Fetches limit + 1 rows to determine hasMore without count(*) overhead.
   * - Caches first page in Redis / Cache with short TTL (FR-068).
   */
  async getActivityFeed(
    shardClient: ShardPrismaClient,
    teamId: string,
    params: { limit: number; cursor?: string }
  ): Promise<ActivityFeedResponse> {
    const limit = params.limit;
    const isFirstPage = !params.cursor;

    // 1. First-page cache lookup (FR-068)
    if (isFirstPage) {
      try {
        const cached = await this.cache.getFirstPage(teamId, limit);
        if (cached) {
          return cached;
        }
      } catch {
        // Cache failures must never block database-backed reads
      }
    }

    // 2. Decode cursor if provided
    let cursorWhereClause: any = undefined;
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      const cursorDate = new Date(decoded.t);

      // PRD Section 5.5 Line 506: Order is createdAt DESC, id DESC.
      // Records older than the cursor:
      // either createdAt < cursor.t OR (createdAt == cursor.t AND id < cursor.id)
      cursorWhereClause = {
        OR: [
          { createdAt: { lt: cursorDate } },
          {
            createdAt: cursorDate,
            id: { lt: decoded.id },
          },
        ],
      };
    }

    // 3. Query tenant shard database: fetch limit + 1 records
    const whereCondition: any = {
      teamId,
      ...(cursorWhereClause ? cursorWhereClause : {}),
    };

    const records = await shardClient.activityRecord.findMany({
      where: whereCondition,
      orderBy: [
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      take: limit + 1,
    });

    const hasMore = records.length > limit;
    const visibleRecords = hasMore ? records.slice(0, limit) : records;

    const items: ActivityItem[] = visibleRecords.map((rec) => {
      const summaryObj =
        typeof rec.summary === 'object' && rec.summary !== null
          ? (rec.summary as Record<string, unknown>)
          : {};

      return {
        id: rec.id,
        teamId: rec.teamId,
        type: rec.type,
        actor: {
          userId: rec.actorUserId,
          name: rec.actorName,
        },
        shiftId: rec.shiftId ?? null,
        swapRequestId: rec.swapRequestId ?? null,
        swapId: rec.swapRequestId ?? null,
        summary: summaryObj,
        createdAt:
          rec.createdAt instanceof Date
            ? rec.createdAt.toISOString()
            : new Date(rec.createdAt).toISOString(),
      };
    });

    let nextCursor: string | null = null;
    if (hasMore && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = encodeCursor({
        v: 1,
        t: last.createdAt,
        id: last.id,
      });
    }

    const response: ActivityFeedResponse = {
      items,
      nextCursor,
      hasMore,
    };

    // 4. Cache first page on successful fetch (FR-068)
    if (isFirstPage) {
      try {
        await this.cache.setFirstPage(teamId, limit, response);
      } catch {
        // Cache failures do not fail the response
      }
    }

    return response;
  }
}

export const defaultActivityService = new ActivityService();

