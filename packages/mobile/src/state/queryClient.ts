/**
 * Rota Mobile — TanStack Query Configuration & Deterministic Query Keys
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md AR-32 & .agents/rules/mobile-architecture.md
 */

import { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  me: ['auth', 'me'] as const,
  teams: ['teams'] as const,
  teamDetails: (teamId: string) => ['teamDetails', teamId] as const,
  teamMembers: (teamId: string) => ['teamMembers', teamId] as const,
  teamInvitesAll: (teamId: string) => ['teamInvites', teamId] as const,
  teamInvites: (teamId: string, status?: string) =>
    status ? (['teamInvites', teamId, status] as const) : (['teamInvites', teamId] as const),
  invitePreview: (token: string) => ['invites', 'preview', token] as const,
  shifts: (teamId: string, weekKey: string) => ['shifts', teamId, weekKey] as const,
  shiftDetail: (teamId: string, shiftId: string) =>
    ['shifts', teamId, 'detail', shiftId] as const,
  swapsAll: (teamId: string) => ['swaps', teamId] as const,
  swaps: (teamId: string, scope: 'mine' | 'review', status?: string) =>
    status
      ? (['swaps', teamId, scope, status] as const)
      : (['swaps', teamId, scope] as const),
  swapDetail: (teamId: string, swapId: string) =>
    ['swapDetail', teamId, swapId] as const,
  activity: (teamId: string) => ['activity', teamId] as const,
  settings: (userId: string) => ['settings', userId] as const,
  devices: (userId: string) => ['devices', userId] as const,
};

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        gcTime: 15 * 60 * 1000,
        retry: (failureCount, error: unknown) => {
          if (failureCount >= 1) return false;
          if (error && typeof error === 'object' && 'status' in error) {
            const status = (error as { status?: number }).status;
            if (status && status >= 400 && status < 500) {
              return false;
            }
          }
          return true;
        },
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export const appQueryClient = createAppQueryClient();

