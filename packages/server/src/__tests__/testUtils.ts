import { PrismaClient as DirectoryPrismaClient } from '../db/generated/directory/index.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';

export interface InMemoryDbState {
  users: Map<string, any>;
  magicLinkTokens: Map<string, any>;
  passwordResetTokens: Map<string, any>;
  refreshTokens: Map<string, any>;
  devices: Map<string, any>;
  userTeams: Map<string, any>;
  userSettings: Map<string, any>;
  webhookEvents: Map<string, any>;
}

function cloneMap<K, V>(map: Map<K, V>): Map<K, V> {
  const copy = new Map<K, V>();
  for (const [key, value] of map.entries()) {
    copy.set(key, value && typeof value === 'object' ? { ...value } : value);
  }
  return copy;
}

function snapshotState(state: InMemoryDbState): Record<keyof InMemoryDbState, Map<string, any>> {
  return {
    users: cloneMap(state.users),
    magicLinkTokens: cloneMap(state.magicLinkTokens),
    passwordResetTokens: cloneMap(state.passwordResetTokens),
    refreshTokens: cloneMap(state.refreshTokens),
    devices: cloneMap(state.devices),
    userTeams: cloneMap(state.userTeams),
    userSettings: cloneMap(state.userSettings),
    webhookEvents: cloneMap(state.webhookEvents),
  };
}

function restoreState(state: InMemoryDbState, snapshot: Record<keyof InMemoryDbState, Map<string, any>>) {
  const keys: (keyof InMemoryDbState)[] = [
    'users',
    'magicLinkTokens',
    'passwordResetTokens',
    'refreshTokens',
    'devices',
    'userTeams',
    'userSettings',
    'webhookEvents',
  ];
  for (const key of keys) {
    state[key].clear();
    for (const [k, v] of snapshot[key].entries()) {
      state[key].set(k, v);
    }
  }
}

export function createInMemoryDirectoryPrisma(): {
  prisma: DirectoryPrismaClient;
  state: InMemoryDbState;
  reset: () => void;
} {
  const state: InMemoryDbState = {
    users: new Map(),
    magicLinkTokens: new Map(),
    passwordResetTokens: new Map(),
    refreshTokens: new Map(),
    devices: new Map(),
    userTeams: new Map(),
    userSettings: new Map(),
    webhookEvents: new Map(),
  };

  const reset = () => {
    state.users.clear();
    state.magicLinkTokens.clear();
    state.passwordResetTokens.clear();
    state.refreshTokens.clear();
    state.devices.clear();
    state.userTeams.clear();
    state.userSettings.clear();
    state.webhookEvents.clear();
  };

  const prismaMock: any = {
    async $transaction(fnOrArray: any) {
      if (typeof fnOrArray === 'function') {
        const snapshot = snapshotState(state);
        try {
          return await fnOrArray(prismaMock);
        } catch (err) {
          restoreState(state, snapshot);
          throw err;
        }
      }
      if (Array.isArray(fnOrArray)) {
        return await Promise.all(fnOrArray);
      }
      throw new Error('$transaction argument must be a function or array');
    },

    user: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.users.get(where.id) ?? null;
        }
        if (where.email) {
          for (const user of state.users.values()) {
            if (user.email === where.email) return user;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const id = data.id || `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const user = {
          id,
          emailVerifiedAt: null,
          authEpoch: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        state.users.set(id, user);
        return user;
      },
      async update({ where, data }: any) {
        const user = state.users.get(where.id);
        if (!user) throw new Error('Record to update not found');
        if (data.authEpoch?.increment) {
          user.authEpoch += data.authEpoch.increment;
        }
        if (data.passwordHash !== undefined) {
          user.passwordHash = data.passwordHash;
        }
        if (data.emailVerifiedAt !== undefined) {
          user.emailVerifiedAt = data.emailVerifiedAt;
        }
        user.updatedAt = new Date();
        state.users.set(user.id, user);
        return user;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const user of state.users.values()) {
          if (where.email && user.email === where.email) {
            if (data.emailVerifiedAt !== undefined) {
              user.emailVerifiedAt = data.emailVerifiedAt;
            }
            count++;
          }
        }
        return { count };
      },
    },

    magicLinkToken: {
      async findUnique({ where }: any) {
        if (where.tokenHash) {
          for (const token of state.magicLinkTokens.values()) {
            if (token.tokenHash === where.tokenHash) return token;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const id = `mlt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        };
        state.magicLinkTokens.set(id, record);
        return record;
      },
      async update({ where, data }: any) {
        const record = state.magicLinkTokens.get(where.id);
        if (!record) throw new Error('Record to update not found');
        if (data.usedAt !== undefined) {
          record.usedAt = data.usedAt;
        }
        state.magicLinkTokens.set(record.id, record);
        return record;
      },
    },

    passwordResetToken: {
      async findUnique({ where }: any) {
        if (where.tokenHash) {
          for (const token of state.passwordResetTokens.values()) {
            if (token.tokenHash === where.tokenHash) return token;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const id = `prt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          usedAt: null,
          createdAt: new Date(),
          ...data,
        };
        state.passwordResetTokens.set(id, record);
        return record;
      },
      async update({ where, data }: any) {
        const record = state.passwordResetTokens.get(where.id);
        if (!record) throw new Error('Record to update not found');
        if (data.usedAt !== undefined) {
          record.usedAt = data.usedAt;
        }
        state.passwordResetTokens.set(record.id, record);
        return record;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const record of state.passwordResetTokens.values()) {
          const matchUser = !where.userId || record.userId === where.userId;
          const matchUsed = where.usedAt === null ? record.usedAt === null : true;
          const matchExpiry = where.expiresAt?.gt ? record.expiresAt.getTime() > Date.now() : true;
          if (matchUser && matchUsed && matchExpiry) {
            if (data.expiresAt) record.expiresAt = data.expiresAt;
            count++;
          }
        }
        return { count };
      },
    },

    refreshToken: {
      async findUnique({ where }: any) {
        if (where.tokenHash) {
          for (const token of state.refreshTokens.values()) {
            if (token.tokenHash === where.tokenHash) return token;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const id = `rt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const record = {
          id,
          usedAt: null,
          revokedAt: null,
          replacedByTokenId: null,
          createdAt: new Date(),
          ...data,
        };
        state.refreshTokens.set(id, record);
        return record;
      },
      async update({ where, data }: any) {
        const record = state.refreshTokens.get(where.id);
        if (!record) throw new Error('Record to update not found');
        if (data.usedAt !== undefined) record.usedAt = data.usedAt;
        if (data.replacedByTokenId !== undefined) record.replacedByTokenId = data.replacedByTokenId;
        state.refreshTokens.set(record.id, record);
        return record;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const record of state.refreshTokens.values()) {
          const matchId = !where.id || record.id === where.id;
          const matchFamily = !where.familyId || record.familyId === where.familyId;
          const matchUser = !where.userId || record.userId === where.userId;
          const matchNotRevoked = where.revokedAt === null ? record.revokedAt === null : true;
          const matchNotUsed = where.usedAt === null ? record.usedAt === null : true;
          if (matchId && matchFamily && matchUser && matchNotRevoked && matchNotUsed) {
            if (data.revokedAt !== undefined) record.revokedAt = data.revokedAt;
            if (data.usedAt !== undefined) record.usedAt = data.usedAt;
            count++;
          }
        }
        return { count };
      },
    },

    device: {
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [id, dev] of state.devices.entries()) {
          if (!where.userId || dev.userId === where.userId) {
            state.devices.delete(id);
            count++;
          }
        }
        return { count };
      },
    },

    userTeam: {
      async findMany({ where }: any) {
        const list = [];
        for (const ut of state.userTeams.values()) {
          if (!where?.userId || ut.userId === where.userId) {
            list.push(ut);
          }
        }
        return list;
      },
      async create({ data }: any) {
        const key = `${data.userId}:${data.teamId}`;
        const record = { ...data };
        state.userTeams.set(key, record);
        return record;
      },
      async upsert({ where, create, update }: any) {
        const key = `${where.userId_teamId.userId}:${where.userId_teamId.teamId}`;
        const existing = state.userTeams.get(key);
        const record = existing ? { ...existing, ...update } : { ...create };
        state.userTeams.set(key, record);
        return record;
      },
      async update({ where, data }: any) {
        const key = `${where.userId_teamId.userId}:${where.userId_teamId.teamId}`;
        const existing = state.userTeams.get(key);
        if (!existing) {
          throw new Error(`UserTeam not found for ${key}`);
        }
        const updated = { ...existing, ...data };
        state.userTeams.set(key, updated);
        return updated;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const [key, ut] of state.userTeams.entries()) {
          if (where?.userId && ut.userId !== where.userId) continue;
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          state.userTeams.set(key, { ...ut, ...data });
          count++;
        }
        return { count };
      },
      async delete({ where }: any) {
        const key = `${where.userId_teamId.userId}:${where.userId_teamId.teamId}`;
        const existing = state.userTeams.get(key);
        if (!existing) {
          throw new Error(`UserTeam not found for ${key}`);
        }
        state.userTeams.delete(key);
        return existing;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [key, ut] of state.userTeams.entries()) {
          if (where?.userId && ut.userId !== where.userId) continue;
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          state.userTeams.delete(key);
          count++;
        }
        return { count };
      },
    },

    userSettings: {
      async findUnique({ where }: any) {
        if (where.userId) {
          return state.userSettings.get(where.userId) ?? null;
        }
        return null;
      },
      async upsert({ where, create, update }: any) {
        const existing = state.userSettings.get(where.userId);
        const record = existing
          ? { ...existing, ...update }
          : { timeZone: 'UTC', timeZoneUpdatedAt: new Date(), ...create };
        state.userSettings.set(where.userId, record);
        return record;
      },
    },

    webhookEvent: {
      async create({ data }: any) {
        const provider = data.provider || 'flutterwave';
        const key = `${provider}:${data.providerEventId}`;
        if (state.webhookEvents.has(key)) {
          const err: any = new Error(
            `Unique constraint failed on the fields: (\`provider\`,\`providerEventId\`)`
          );
          err.code = 'P2002';
          err.meta = { target: ['provider', 'providerEventId'] };
          throw err;
        }
        const record = {
          id: data.id || `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          provider,
          providerEventId: data.providerEventId,
          eventType: data.eventType,
          payload: data.payload,
          signatureValid: data.signatureValid ?? true,
          status: data.status || 'RECEIVED',
          attempts: data.attempts ?? 0,
          teamId: data.teamId ?? null,
          lastError: data.lastError ?? null,
          receivedAt: data.receivedAt || new Date(),
          processedAt: data.processedAt ?? null,
        };
        state.webhookEvents.set(key, record);
        return record;
      },
      async findUnique({ where }: any) {
        if (where.provider_providerEventId) {
          const key = `${where.provider_providerEventId.provider}:${where.provider_providerEventId.providerEventId}`;
          return state.webhookEvents.get(key) ?? null;
        }
        if (where.id) {
          for (const ev of state.webhookEvents.values()) {
            if (ev.id === where.id) return ev;
          }
        }
        return null;
      },
      async findMany({ where }: any = {}) {
        let results = Array.from(state.webhookEvents.values());
        if (where?.status) {
          results = results.filter((ev) => ev.status === where.status);
        }
        if (where?.provider) {
          results = results.filter((ev) => ev.provider === where.provider);
        }
        return results;
      },
      async count({ where }: any = {}) {
        let results = Array.from(state.webhookEvents.values());
        if (where?.status) {
          results = results.filter((ev) => ev.status === where.status);
        }
        if (where?.provider) {
          results = results.filter((ev) => ev.provider === where.provider);
        }
        return results.length;
      },
    },
  };

  return {
    prisma: prismaMock as DirectoryPrismaClient,
    state,
    reset,
  };
}
