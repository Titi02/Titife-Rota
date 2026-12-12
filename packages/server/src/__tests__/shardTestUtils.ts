import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient as ShardPrismaClient } from '../db/generated/shard/index.js';

export interface InMemoryShardState {
  teams: Map<string, any>;
  invites: Map<string, any>;
  shifts: Map<string, any>;
  memberships: Map<string, any>;
  activityRecords: Map<string, any>;
  swapRequests: Map<string, any>;
  idempotencyRecords: Map<string, any>;
  subscriptions: Map<string, any>;
  billingQuotes: Map<string, any>;
  paymentAttempts: Map<string, any>;
  ledgerEntries: Map<string, any>;
  queryRawCalls: Array<{ sql: string; values: unknown[] }>;
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

export function createInMemoryShardPrisma(): {
  prisma: ShardPrismaClient;
  state: InMemoryShardState;
  reset: () => void;
} {
  const state: InMemoryShardState = {
    teams: new Map(),
    invites: new Map(),
    shifts: new Map(),
    memberships: new Map(),
    activityRecords: new Map(),
    swapRequests: new Map(),
    idempotencyRecords: new Map(),
    subscriptions: new Map(),
    billingQuotes: new Map(),
    paymentAttempts: new Map(),
    ledgerEntries: new Map(),
    queryRawCalls: [],
  };
  const lockQueues = new Map<string, Promise<void>>();
  const txStorage = new AsyncLocalStorage<{
    undoLogs: Array<() => void>;
    heldLocks: Map<string, () => void>;
  }>();

  const reset = () => {
    state.teams.clear();
    state.invites.clear();
    state.shifts.clear();
    state.memberships.clear();
    state.activityRecords.clear();
    state.swapRequests.clear();
    state.idempotencyRecords.clear();
    state.subscriptions.clear();
    state.billingQuotes.clear();
    state.paymentAttempts.clear();
    state.ledgerEntries.clear();
    state.queryRawCalls.length = 0;
    lockQueues.clear();
  };

  function recordAndSet(map: Map<string, any>, key: string, nextValue: any) {
    const undoLogs = txStorage.getStore()?.undoLogs;
    if (undoLogs) {
      const hadPrev = map.has(key);
      const prevValue = hadPrev ? cloneValue(map.get(key)) : undefined;
      undoLogs.push(() => {
        if (hadPrev) {
          map.set(key, prevValue);
        } else {
          map.delete(key);
        }
      });
    }
    map.set(key, nextValue);
  }

  function recordAndDelete(map: Map<string, any>, key: string) {
    const undoLogs = txStorage.getStore()?.undoLogs;
    if (undoLogs && map.has(key)) {
      const prevValue = cloneValue(map.get(key));
      undoLogs.push(() => {
        map.set(key, prevValue);
      });
    }
    map.delete(key);
  }

  async function acquireLock(lockKey: string): Promise<void> {
    const heldLocks = txStorage.getStore()?.heldLocks;
    if (!heldLocks || heldLocks.has(lockKey)) {
      return;
    }
    const prev = lockQueues.get(lockKey) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const currentDone = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = prev.then(() => currentDone);
    lockQueues.set(lockKey, tail);
    heldLocks.set(lockKey, () => {
      releaseCurrent();
      if (lockQueues.get(lockKey) === tail) {
        lockQueues.delete(lockKey);
      }
    });
    await prev;
  }

  const prismaMock: any = {
    async $transaction(fnOrArray: any) {
      if (typeof fnOrArray === 'function') {
        const txUndoLogs: Array<() => void> = [];
        const txHeldLocks = new Map<string, () => void>();
        try {
          return await txStorage.run(
            { undoLogs: txUndoLogs, heldLocks: txHeldLocks },
            () => fnOrArray(prismaMock)
          );
        } catch (err) {
          for (let i = txUndoLogs.length - 1; i >= 0; i--) {
            txUndoLogs[i]();
          }
          throw err;
        } finally {
          for (const release of txHeldLocks.values()) {
            release();
          }
          txHeldLocks.clear();
        }
      }
      if (Array.isArray(fnOrArray)) {
        return await Promise.all(fnOrArray);
      }
      throw new Error('$transaction argument must be a function or array');
    },

    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = Array.isArray(strings) ? strings.join(' ') : String(strings);
      state.queryRawCalls.push({ sql: sql.trim(), values });

      const hasForUpdate = /FOR\s+UPDATE/i.test(sql);
      const firstId = values.length > 0 ? String(values[0]) : '';

      if (/FROM\s+"Subscription"/i.test(sql) && firstId) {
        if (hasForUpdate) {
          await acquireLock(`team-capacity:${firstId}`);
        }
        const sub = state.subscriptions.get(firstId);
        return sub ? [{ id: sub.id }] : [];
      }

      if (/FROM\s+"Team"/i.test(sql) && firstId) {
        if (hasForUpdate) {
          await acquireLock(`team-capacity:${firstId}`);
        }
        const team = state.teams.get(firstId);
        return team ? [{ id: team.id }] : [];
      }

      if (/FROM\s+"SwapRequest"/i.test(sql) && firstId) {
        if (hasForUpdate) {
          await acquireLock(`swap-row:${firstId}`);
        }
        const swap = state.swapRequests.get(firstId);
        return swap ? [{ id: swap.id }] : [];
      }

      if (/FROM\s+"PaymentAttempt"/i.test(sql) && firstId) {
        if (hasForUpdate) {
          await acquireLock(`payment-attempt:${firstId}`);
        }
        const pa = state.paymentAttempts.get(firstId);
        return pa ? [{ id: pa.id }] : [];
      }

      if (/INSERT\s+INTO\s+"NotificationLog"/i.test(sql)) {
        return [{ id: 'notif-1' }];
      }

      return [];
    },

    async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      await prismaMock.$queryRaw(strings, ...values);
      return 1;
    },

    membership: {
      async findUnique({ where }: any) {
        if (where.teamId_userId) {
          const key = `${where.teamId_userId.teamId}:${where.teamId_userId.userId}`;
          return state.memberships.get(key) ?? null;
        }
        if (where.id) {
          return state.memberships.get(where.id) ?? null;
        }
        return null;
      },
      async findMany({ where }: any) {
        const seen = new Set<string>();
        const results: any[] = [];
        for (const m of state.memberships.values()) {
          if (seen.has(m.id)) continue;
          if (where?.teamId && m.teamId !== where.teamId) continue;
          if (typeof where?.userId === 'string' && m.userId !== where.userId) continue;
          if (where?.userId?.in && !where.userId.in.includes(m.userId)) continue;
          seen.add(m.id);
          results.push(m);
        }
        return results;
      },
      async create({ data }: any) {
        const id = data.id || `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          joinedAt: new Date(),
          ...data,
        };
        const key = `${record.teamId}:${record.userId}`;
        recordAndSet(state.memberships, key, record);
        recordAndSet(state.memberships, id, record);
        return record;
      },
      async update({ where, data }: any) {
        let existing: any = null;
        if (where.teamId_userId) {
          existing = state.memberships.get(
            `${where.teamId_userId.teamId}:${where.teamId_userId.userId}`
          );
        } else if (where.id) {
          existing = state.memberships.get(where.id);
        }
        if (!existing) throw new Error('Membership not found');
        const updated = { ...existing, ...data };
        recordAndSet(state.memberships, `${updated.teamId}:${updated.userId}`, updated);
        recordAndSet(state.memberships, updated.id, updated);
        return updated;
      },
      async delete({ where }: any) {
        let existing: any = null;
        if (where.teamId_userId) {
          existing = state.memberships.get(
            `${where.teamId_userId.teamId}:${where.teamId_userId.userId}`
          );
        } else if (where.id) {
          existing = state.memberships.get(where.id);
        }
        if (!existing) throw new Error('Membership not found');
        recordAndDelete(state.memberships, `${existing.teamId}:${existing.userId}`);
        recordAndDelete(state.memberships, existing.id);
        return existing;
      },
    },

    shift: {
      async findFirst({ where }: any) {
        for (const s of state.shifts.values()) {
          if (where.id && s.id !== where.id) continue;
          if (where.id?.not && s.id === where.id.not) continue;
          if (where.teamId && s.teamId !== where.teamId) continue;
          if (where.assigneeUserId && s.assigneeUserId !== where.assigneeUserId) continue;
          if (where.deletedAt === null && s.deletedAt !== null) continue;

          if (where.startsAt?.lt) {
            const boundaryEnd = new Date(where.startsAt.lt).getTime();
            if (new Date(s.startsAt).getTime() >= boundaryEnd) continue;
          }
          if (where.endsAt?.gt) {
            const boundaryStart = new Date(where.endsAt.gt).getTime();
            if (new Date(s.endsAt).getTime() <= boundaryStart) continue;
          }

          return s;
        }
        return null;
      },
      async findUnique({ where }: any) {
        if (where.id) {
          const shift = state.shifts.get(where.id);
          return shift && shift.deletedAt === null ? shift : null;
        }
        return null;
      },
      async findMany({ where, orderBy, take }: any) {
        let results: any[] = [];
        for (const s of state.shifts.values()) {
          if (where.teamId && s.teamId !== where.teamId) continue;
          if (where.assigneeUserId && s.assigneeUserId !== where.assigneeUserId) continue;
          if (where.deletedAt === null && s.deletedAt !== null) continue;

          if (where.startsAt?.lt) {
            const windowEnd = new Date(where.startsAt.lt).getTime();
            if (new Date(s.startsAt).getTime() >= windowEnd) continue;
          }
          if (where.startsAt?.lte) {
            const windowEnd = new Date(where.startsAt.lte).getTime();
            if (new Date(s.startsAt).getTime() > windowEnd) continue;
          }
          if (where.endsAt?.gte) {
            const windowStart = new Date(where.endsAt.gte).getTime();
            if (new Date(s.endsAt).getTime() < windowStart) continue;
          }
          if (where.endsAt?.gt) {
            const gtMs = new Date(where.endsAt.gt).getTime();
            if (new Date(s.endsAt).getTime() <= gtMs) continue;
          }

          results.push(s);
        }

        if (orderBy?.startsAt === 'asc') {
          results.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
        }

        if (take && typeof take === 'number') {
          results = results.slice(0, take);
        }

        return results;
      },
      async create({ data }: any) {
        const id = data.id || `shift-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          version: 1,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
          startsAt: new Date(data.startsAt),
          endsAt: new Date(data.endsAt),
        };
        recordAndSet(state.shifts, id, record);
        return record;
      },
      async update({ where, data }: any) {
        const shift = state.shifts.get(where.id);
        if (!shift) throw new Error('Shift record not found to update');
        const updated = {
          ...shift,
          ...data,
          startsAt: data.startsAt ? new Date(data.startsAt) : shift.startsAt,
          endsAt: data.endsAt ? new Date(data.endsAt) : shift.endsAt,
          updatedAt: new Date(),
        };
        recordAndSet(state.shifts, where.id, updated);
        return updated;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const shift of state.shifts.values()) {
          if (where?.id && shift.id !== where.id) continue;
          if (where?.teamId && shift.teamId !== where.teamId) continue;
          if (where?.deletedAt === null && shift.deletedAt !== null) continue;
          if (where?.version !== undefined && shift.version !== where.version) continue;

          const nextAssignee = data.assigneeUserId ?? shift.assigneeUserId;
          const nextStartsAt = data.startsAt ? new Date(data.startsAt) : shift.startsAt;
          const nextEndsAt = data.endsAt ? new Date(data.endsAt) : shift.endsAt;

          for (const other of state.shifts.values()) {
            if (other.id === shift.id) continue;
            if (other.teamId !== shift.teamId) continue;
            if (other.deletedAt !== null) continue;
            if (other.assigneeUserId !== nextAssignee) continue;
            const overlaps =
              new Date(other.startsAt).getTime() < new Date(nextEndsAt).getTime() &&
              new Date(other.endsAt).getTime() > new Date(nextStartsAt).getTime();
            if (overlaps) {
              throw Object.assign(
                new Error('conflicting key value violates exclusion constraint "shift_no_overlap"'),
                { code: '23P01' }
              );
            }
          }

          const updated = {
            ...shift,
            ...data,
            startsAt: nextStartsAt,
            endsAt: nextEndsAt,
            updatedAt: new Date(),
          };
          recordAndSet(state.shifts, shift.id, updated);
          count++;
        }
        return { count };
      },
    },

    activityRecord: {
      async create({ data }: any) {
        const id = data.id || `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: data.createdAt ? new Date(data.createdAt) : new Date(),
          ...data,
        };
        recordAndSet(state.activityRecords, id, record);
        return record;
      },
      async findMany({ where, orderBy, take }: any = {}) {
        let list: any[] = [];
        for (const act of state.activityRecords.values()) {
          if (where?.teamId && act.teamId !== where.teamId) continue;
          if (where?.shiftId && act.shiftId !== where.shiftId) continue;
          if (where?.swapRequestId && act.swapRequestId !== where.swapRequestId) continue;
          if (where?.type && act.type !== where.type) continue;

          if (where?.OR && Array.isArray(where.OR)) {
            const matchesOr = where.OR.some((branch: any) => {
              let branchMatches = true;
              if (branch.createdAt?.lt) {
                const targetTime = new Date(branch.createdAt.lt).getTime();
                const actTime = new Date(act.createdAt).getTime();
                branchMatches = branchMatches && actTime < targetTime;
              }
              if (
                branch.createdAt &&
                !(branch.createdAt as any).lt &&
                (branch.createdAt instanceof Date || typeof branch.createdAt === 'string')
              ) {
                const targetTime = new Date(branch.createdAt).getTime();
                const actTime = new Date(act.createdAt).getTime();
                branchMatches = branchMatches && actTime === targetTime;
              }
              if (branch.id?.lt) {
                branchMatches = branchMatches && act.id < branch.id.lt;
              }
              return branchMatches;
            });
            if (!matchesOr) continue;
          }

          list.push(act);
        }

        if (orderBy) {
          list.sort((a, b) => {
            const timeA = new Date(a.createdAt).getTime();
            const timeB = new Date(b.createdAt).getTime();
            if (timeA !== timeB) return timeB - timeA;
            return b.id.localeCompare(a.id);
          });
        }

        if (take !== undefined && typeof take === 'number') {
          list = list.slice(0, take);
        }

        return list;
      },
    },

    team: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.teams.get(where.id) ?? null;
        }
        return null;
      },
      async create({ data }: any) {
        const id = data.id || `team-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        recordAndSet(state.teams, id, record);
        return record;
      },
    },

    invite: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.invites.get(where.id) ?? null;
        }
        if (where.tokenHash) {
          for (const inv of state.invites.values()) {
            if (inv.tokenHash === where.tokenHash) return inv;
          }
        }
        return null;
      },
      async findMany({ where, orderBy }: any) {
        const results: any[] = [];
        for (const inv of state.invites.values()) {
          if (where?.teamId && inv.teamId !== where.teamId) continue;
          if (where?.status && inv.status !== where.status) continue;
          if (where?.id?.not && inv.id === where.id.not) continue;
          if (where?.email !== undefined && inv.email !== where.email) continue;
          if (where?.expiresAt?.gt) {
            const gtMs = new Date(where.expiresAt.gt).getTime();
            if (new Date(inv.expiresAt).getTime() <= gtMs) continue;
          }
          if (where?.expiresAt?.lte) {
            const lteMs = new Date(where.expiresAt.lte).getTime();
            if (new Date(inv.expiresAt).getTime() > lteMs) continue;
          }
          results.push(inv);
        }
        if (orderBy?.createdAt === 'desc') {
          results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } else if (orderBy?.createdAt === 'asc') {
          results.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        }
        return results;
      },
      async create({ data }: any) {
        const id = data.id || `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          status: 'PENDING',
          acceptedByUserId: null,
          acceptedAt: null,
          createdAt: new Date(),
          ...data,
        };
        recordAndSet(state.invites, id, record);
        return record;
      },
      async update({ where, data }: any) {
        const existing = state.invites.get(where.id);
        if (!existing) throw new Error('Invite not found');
        const updated = { ...existing, ...data };
        recordAndSet(state.invites, existing.id, updated);
        return updated;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const inv of state.invites.values()) {
          if (where?.teamId && inv.teamId !== where.teamId) continue;
          if (where?.status && inv.status !== where.status) continue;
          if (where?.expiresAt?.lte) {
            const lteMs = new Date(where.expiresAt.lte).getTime();
            if (new Date(inv.expiresAt).getTime() > lteMs) continue;
          }
          if (where?.expiresAt?.gt) {
            const gtMs = new Date(where.expiresAt.gt).getTime();
            if (new Date(inv.expiresAt).getTime() <= gtMs) continue;
          }
          const updated = { ...inv, ...data };
          recordAndSet(state.invites, inv.id, updated);
          count++;
        }
        return { count };
      },
    },

    swapRequest: {
      async findFirst({ where }: any) {
        const list = await (prismaMock as any).swapRequest.findMany({ where });
        return list[0] ?? null;
      },
      async findMany({ where }: any) {
        const results: any[] = [];
        for (const swap of state.swapRequests.values()) {
          if (where?.id) {
            if (typeof where.id === 'string' && swap.id !== where.id) continue;
            if (where.id?.in && !where.id.in.includes(swap.id)) continue;
          }
          if (where?.teamId && swap.teamId !== where.teamId) continue;
          if (where?.shiftId) {
            if (typeof where.shiftId === 'string' && swap.shiftId !== where.shiftId) continue;
            if (where.shiftId?.in && !where.shiftId.in.includes(swap.shiftId)) continue;
          }
          if (where?.status) {
            if (typeof where.status === 'string' && swap.status !== where.status) continue;
            if (where.status?.in && !where.status.in.includes(swap.status)) continue;
          }
          if (where?.requesterUserId) {
            if (typeof where.requesterUserId === 'string' && swap.requesterUserId !== where.requesterUserId) continue;
            if (where.requesterUserId?.not && swap.requesterUserId === where.requesterUserId.not) continue;
          }
          if (where?.targetUserId) {
            if (typeof where.targetUserId === 'string' && swap.targetUserId !== where.targetUserId) continue;
            if (where.targetUserId?.not && swap.targetUserId === where.targetUserId.not) continue;
          }
          if (where?.version !== undefined && swap.version !== where.version) continue;
          if (Array.isArray(where?.OR)) {
            const matchedOr = where.OR.some((clause: Record<string, unknown>) =>
              Object.entries(clause).every(([k, v]) => swap[k] === v)
            );
            if (!matchedOr) continue;
          }
          results.push(swap);
        }
        results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        return results;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const swap of state.swapRequests.values()) {
          if (where?.id) {
            if (typeof where.id === 'string' && swap.id !== where.id) continue;
            if (where.id?.in && !where.id.in.includes(swap.id)) continue;
          }
          if (where?.teamId && swap.teamId !== where.teamId) continue;
          if (where?.shiftId && swap.shiftId !== where.shiftId) continue;
          if (where?.status) {
            if (typeof where.status === 'string' && swap.status !== where.status) continue;
            if (where.status?.in && !where.status.in.includes(swap.status)) continue;
          }
          if (where?.version !== undefined && swap.version !== where.version) continue;
          const updated = { ...swap, ...data, updatedAt: new Date() };
          recordAndSet(state.swapRequests, swap.id, updated);
          count++;
        }
        return { count };
      },
      async create({ data }: any) {
        const activeStatuses = new Set(['PENDING_COLLEAGUE', 'PENDING_MANAGER']);
        const statusToCreate = data.status ?? 'PENDING_COLLEAGUE';
        if (activeStatuses.has(statusToCreate)) {
          for (const existing of state.swapRequests.values()) {
            if (existing.shiftId === data.shiftId && activeStatuses.has(existing.status)) {
              throw Object.assign(
                new Error('Unique constraint failed on the fields: (`swap_one_active_per_shift`)'),
                { code: 'P2002' }
              );
            }
          }
        }
        const id = data.id || `swap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          status: statusToCreate,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        recordAndSet(state.swapRequests, id, record);
        return record;
      },
    },

    idempotencyRecord: {
      async findFirst({ where }: any) {
        for (const r of state.idempotencyRecords.values()) {
          if (where?.teamId && r.teamId !== where.teamId) continue;
          if (where?.key && r.key !== where.key) continue;
          if (where?.userId && r.userId !== where.userId) continue;
          return r;
        }
        return null;
      },
      async findUnique({ where }: any) {
        if (where?.teamId_userId_key) {
          const { teamId, userId, key } = where.teamId_userId_key;
          const composite = `${teamId}:${userId}:${key}`;
          return state.idempotencyRecords.get(composite) ?? null;
        }
        if (where?.id) {
          return state.idempotencyRecords.get(where.id) ?? null;
        }
        return null;
      },
      async create({ data }: any) {
        const composite = `${data.teamId}:${data.userId}:${data.key}`;
        if (state.idempotencyRecords.has(composite)) {
          throw Object.assign(
            new Error('Unique constraint failed on the fields: (`teamId`,`userId`,`key`)'),
            { code: 'P2002' }
          );
        }
        const id = data.id || `idem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: new Date(),
          ...data,
        };
        recordAndSet(state.idempotencyRecords, composite, record);
        recordAndSet(state.idempotencyRecords, id, record);
        return record;
      },
      async update({ where, data }: any) {
        const existing = state.idempotencyRecords.get(where.id);
        if (!existing) throw new Error('IdempotencyRecord not found');
        const updated = { ...existing, ...data };
        const composite = `${updated.teamId}:${updated.userId}:${updated.key}`;
        recordAndSet(state.idempotencyRecords, composite, updated);
        recordAndSet(state.idempotencyRecords, updated.id, updated);
        return updated;
      },
      async delete({ where }: any) {
        const existing = state.idempotencyRecords.get(where.id);
        if (!existing) throw new Error('IdempotencyRecord not found');
        const composite = `${existing.teamId}:${existing.userId}:${existing.key}`;
        recordAndDelete(state.idempotencyRecords, composite);
        recordAndDelete(state.idempotencyRecords, existing.id);
        return existing;
      },
    },

    subscription: {
      async findUnique({ where }: any) {
        if (where.teamId) {
          return state.subscriptions.get(where.teamId) ?? null;
        }
        if (where.id) {
          for (const s of state.subscriptions.values()) {
            if (s.id === where.id) return s;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const id = data.id || `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        recordAndSet(state.subscriptions, data.teamId, record);
        return record;
      },
      async update({ where, data }: any) {
        let existing: any = null;
        if (where.teamId) {
          existing = state.subscriptions.get(where.teamId);
        } else if (where.id) {
          for (const s of state.subscriptions.values()) {
            if (s.id === where.id) {
              existing = s;
              break;
            }
          }
        }
        if (!existing) throw new Error('Subscription not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        recordAndSet(state.subscriptions, existing.teamId, updated);
        return updated;
      },
    },

    billingQuote: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.billingQuotes.get(where.id) ?? null;
        }
        return null;
      },
      async create({ data }: any) {
        const id = data.id || `quote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: new Date(),
          ...data,
        };
        recordAndSet(state.billingQuotes, id, record);
        return record;
      },
      async update({ where, data }: any) {
        const existing = state.billingQuotes.get(where.id);
        if (!existing) throw new Error('BillingQuote not found');
        const updated = { ...existing, ...data };
        recordAndSet(state.billingQuotes, where.id, updated);
        return updated;
      },
    },

    paymentAttempt: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.paymentAttempts.get(where.id) ?? null;
        }
        if (where.providerReference) {
          for (const p of state.paymentAttempts.values()) {
            if (p.providerReference === where.providerReference) return p;
          }
        }
        if (where.teamId_idempotencyKey) {
          const { teamId, idempotencyKey } = where.teamId_idempotencyKey;
          for (const p of state.paymentAttempts.values()) {
            if (p.teamId === teamId && p.idempotencyKey === idempotencyKey) return p;
          }
        }
        return null;
      },
      async findFirst({ where }: any) {
        for (const p of state.paymentAttempts.values()) {
          if (where.id && typeof where.id === 'string' && p.id !== where.id) continue;
          if (where.id?.not && p.id === where.id.not) continue;
          if (where.teamId && p.teamId !== where.teamId) continue;
          if (where.status) {
            if (typeof where.status === 'string' && p.status !== where.status) continue;
            if (where.status?.in && !where.status.in.includes(p.status)) continue;
          }
          if (where.purpose) {
            if (typeof where.purpose === 'string' && p.purpose !== where.purpose) continue;
            if (where.purpose?.in && !where.purpose.in.includes(p.purpose)) continue;
          }
          if (where.providerReference && p.providerReference !== where.providerReference) continue;
          if (where.providerTransactionId && p.providerTransactionId !== where.providerTransactionId) continue;
          if (
            where.createdAt?.gte &&
            new Date(p.createdAt).getTime() < new Date(where.createdAt.gte).getTime()
          )
            continue;
          return p;
        }
        return null;
      },
      async findMany({ where, orderBy, take }: any) {
        let results = Array.from(state.paymentAttempts.values()).filter((p) => {
          if (where?.id && typeof where.id === 'string' && p.id !== where.id) return false;
          if (where?.id?.not && p.id === where.id.not) return false;
          if (where?.teamId && p.teamId !== where.teamId) return false;
          if (where?.quoteId && p.quoteId !== where.quoteId) return false;
          if (where?.status) {
            if (typeof where.status === 'string' && p.status !== where.status) return false;
            if (where.status?.in && !where.status.in.includes(p.status)) return false;
            if (where.status?.notIn && where.status.notIn.includes(p.status)) return false;
          }
          if (where?.providerReference && p.providerReference !== where.providerReference) return false;
          if (where?.providerTransactionId && p.providerTransactionId !== where.providerTransactionId) return false;
          if (where?.lastSweptAt === null && p.lastSweptAt != null) return false;
          if (where?.lastSweptAt?.not === null && (p.lastSweptAt === null || p.lastSweptAt === undefined)) return false;
          if (where?.lastSweptAt?.lte && (p.lastSweptAt == null || new Date(p.lastSweptAt).getTime() > new Date(where.lastSweptAt.lte).getTime())) return false;
          if (where?.createdAt?.gte && new Date(p.createdAt).getTime() < new Date(where.createdAt.gte).getTime()) return false;
          if (where?.createdAt?.lte && new Date(p.createdAt).getTime() > new Date(where.createdAt.lte).getTime()) return false;
          return true;
        });
        if (orderBy?.createdAt === 'desc') {
          results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } else if (orderBy?.createdAt === 'asc') {
          results.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        } else if (orderBy?.lastSweptAt === 'asc') {
          results.sort((a, b) => {
            const timeA = a.lastSweptAt ? new Date(a.lastSweptAt).getTime() : 0;
            const timeB = b.lastSweptAt ? new Date(b.lastSweptAt).getTime() : 0;
            return timeA - timeB;
          });
        }
        if (take && typeof take === 'number') {
          results = results.slice(0, take);
        }
        return results;
      },
      async create({ data }: any) {
        const id = data.id || `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        recordAndSet(state.paymentAttempts, id, record);
        return record;
      },
      async update({ where, data }: any) {
        const existing = state.paymentAttempts.get(where.id);
        if (!existing) throw new Error('PaymentAttempt not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        recordAndSet(state.paymentAttempts, where.id, updated);
        return updated;
      },
    },

    ledgerEntry: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.ledgerEntries.get(where.id) ?? null;
        }
        if (where.sourceEventId_kind) {
          const { sourceEventId, kind } = where.sourceEventId_kind;
          for (const e of state.ledgerEntries.values()) {
            if (e.sourceEventId === sourceEventId && e.kind === kind) return e;
          }
        }
        return null;
      },
      async findMany({ where, orderBy, take }: any) {
        let results = Array.from(state.ledgerEntries.values()).filter((e) => {
          if (where?.teamId && e.teamId !== where.teamId) return false;
          if (where?.seq?.lt && BigInt(e.seq) >= BigInt(where.seq.lt)) return false;
          return true;
        });
        results.sort((a, b) => {
          const diff = BigInt(b.seq) - BigInt(a.seq);
          return diff > 0n ? 1 : diff < 0n ? -1 : 0;
        });
        if (take && typeof take === 'number') {
          results = results.slice(0, take);
        }
        return results;
      },
      async create({ data }: any) {
        if (data.sourceEventId) {
          for (const e of state.ledgerEntries.values()) {
            if (e.sourceEventId === data.sourceEventId && e.kind === data.kind) {
              const err: any = new Error('Unique constraint failed on sourceEventId and kind');
              err.code = 'P2002';
              throw err;
            }
          }
        }
        const id = data.id || `ledger-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const seq = BigInt(state.ledgerEntries.size + 1);
        const record = {
          id,
          seq,
          creditDeltaCents: 0,
          createdAt: new Date(),
          ...data,
        };
        recordAndSet(state.ledgerEntries, id, record);
        return record;
      },
    },
  };

  return {
    prisma: prismaMock as ShardPrismaClient,
    state,
    reset,
  };
}
