/**
 * Unit Tests: Expo Push HTTP Client (Stage 2.2A)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (FR-111..FR-127), Section 6.4 (Send decision)
 * - Tests batching, ticket parsing, rate limits, timeouts, DeviceNotRegistered, and transient/permanent errors.
 * - 100% isolated unit tests with mock fetch; zero external network requests.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ExpoPushClient,
  ExpoPushMessage,
  ExpoPushResponse,
} from '../../infra/expo/expo.client.js';

describe('ExpoPushClient (Stage 2.2A Foundation)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('isExpoPushToken', () => {
    it('accepts valid ExponentPushToken and ExpoPushToken formats', () => {
      expect(ExpoPushClient.isExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
      expect(ExpoPushClient.isExpoPushToken('ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
      expect(ExpoPushClient.isExpoPushToken('12345678901234567890123456789012')).toBe(true); // 32 chars
    });

    it('rejects invalid or malformed tokens', () => {
      expect(ExpoPushClient.isExpoPushToken('')).toBe(false);
      expect(ExpoPushClient.isExpoPushToken('short-token')).toBe(false);
      expect(ExpoPushClient.isExpoPushToken(null)).toBe(false);
      expect(ExpoPushClient.isExpoPushToken(undefined)).toBe(false);
      expect(ExpoPushClient.isExpoPushToken(12345)).toBe(false);
      expect(ExpoPushClient.isExpoPushToken('a'.repeat(300))).toBe(false); // exceeds 256
    });
  });

  describe('chunkMessages', () => {
    it('chunks message arrays exceeding 100 into batches of 100', () => {
      const client = new ExpoPushClient();
      const messages: ExpoPushMessage[] = Array.from({ length: 250 }, (_, i) => ({
        to: `ExponentPushToken[user-${i}]`,
        body: `Test ${i}`,
      }));

      const chunks = client.chunkMessages(messages);
      expect(chunks.length).toBe(3);
      expect(chunks[0].length).toBe(100);
      expect(chunks[1].length).toBe(100);
      expect(chunks[2].length).toBe(50);
    });

    it('returns empty array when messages array is empty', () => {
      const client = new ExpoPushClient();
      expect(client.chunkMessages([]).length).toBe(0);
    });
  });

  describe('sendPushNotifications', () => {
    it('successfully sends push messages and parses ticket IDs', async () => {
      const mockResponse: ExpoPushResponse = {
        data: [
          { status: 'ok', id: 'ticket-uuid-1' },
          { status: 'ok', id: 'ticket-uuid-2' },
        ],
      };

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      });

      const client = new ExpoPushClient({
        fetchFn: mockFetch as any,
        accessToken: 'secret-expo-token',
      });

      const messages: ExpoPushMessage[] = [
        {
          to: 'ExponentPushToken[user-1]',
          title: 'Shift Notice',
          body: 'Your shift has been assigned',
          channelId: 'shift-urgent',
        },
        {
          to: 'ExponentPushToken[user-2]',
          title: 'Shift Notice',
          body: 'Your shift has been assigned',
          channelId: 'default',
        },
      ];

      const result = await client.sendPushNotifications(messages);

      expect(result.totalMessages).toBe(2);
      expect(result.successfulTickets).toEqual(['ticket-uuid-1', 'ticket-uuid-2']);
      expect(result.deviceNotRegisteredTokens.length).toBe(0);
      expect(result.hasTransientFailures).toBe(false);
      expect(result.ticketResults[0].status).toBe('ok');
      expect(result.ticketResults[0].ticketId).toBe('ticket-uuid-1');

      // Verify Authorization header and URL
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(ExpoPushClient.DEFAULT_API_URL);
      expect(init.headers['Authorization']).toBe('Bearer secret-expo-token');
      expect(init.headers['Content-Type']).toBe('application/json');
    });

    it('identifies DeviceNotRegistered and flags token for deletion (FR-121 / AC-PUSH-3)', async () => {
      const mockResponse: ExpoPushResponse = {
        data: [
          { status: 'ok', id: 'ticket-valid' },
          {
            status: 'error',
            message: '"ExponentPushToken[stale-token]" is not a registered push token',
            details: { error: 'DeviceNotRegistered' },
          },
        ],
      };

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      });

      const client = new ExpoPushClient({ fetchFn: mockFetch as any });

      const messages: ExpoPushMessage[] = [
        { to: 'ExponentPushToken[valid-token]', body: 'Valid' },
        { to: 'ExponentPushToken[stale-token]', body: 'Stale' },
      ];

      const result = await client.sendPushNotifications(messages);

      expect(result.successfulTickets).toEqual(['ticket-valid']);
      expect(result.deviceNotRegisteredTokens).toEqual(['ExponentPushToken[stale-token]']);
      expect(result.permanentErrors.length).toBe(1);
      expect(result.ticketResults[1].isDeviceNotRegistered).toBe(true);
      expect(result.ticketResults[1].isTransient).toBe(false);
    });

    it('classifies HTTP 429 rate limiting as a transient error', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => 'Rate limit exceeded',
      });

      const client = new ExpoPushClient({ fetchFn: mockFetch as any });

      const result = await client.sendPushNotifications([
        { to: 'ExponentPushToken[user-1]', body: 'Rate limit test' },
      ]);

      expect(result.successfulTickets.length).toBe(0);
      expect(result.hasTransientFailures).toBe(true);
      expect(result.transientErrors[0]).toContain('HTTP 429');
      expect(result.ticketResults[0].isTransient).toBe(true);
    });

    it('classifies HTTP 5xx server errors as transient errors', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => 'Service Unavailable',
      });

      const client = new ExpoPushClient({ fetchFn: mockFetch as any });

      const result = await client.sendPushNotifications([
        { to: 'ExponentPushToken[user-1]', body: '503 test' },
      ]);

      expect(result.successfulTickets.length).toBe(0);
      expect(result.hasTransientFailures).toBe(true);
      expect(result.transientErrors[0]).toContain('HTTP 503');
    });

    it('handles request timeout gracefully as a transient failure', async () => {
      // Simulate hanging fetch
      const mockFetch = vi.fn().mockImplementation(
        () => new Promise(() => {}) // never resolves
      );

      const client = new ExpoPushClient({
        fetchFn: mockFetch as any,
        timeoutMs: 50, // Short deadline for test
      });

      const result = await client.sendPushNotifications([
        { to: 'ExponentPushToken[user-1]', body: 'Timeout test' },
      ]);

      expect(result.successfulTickets.length).toBe(0);
      expect(result.hasTransientFailures).toBe(true);
      expect(result.transientErrors[0]).toContain('timed out');
      expect(result.ticketResults[0].isTransient).toBe(true);
    });

    it('handles top-level Expo error objects as transient failures', async () => {
      const mockResponse: ExpoPushResponse = {
        errors: [{ code: 'INTERNAL_ERROR', message: 'Temporary Expo relay maintenance' }],
      };

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      });

      const client = new ExpoPushClient({ fetchFn: mockFetch as any });

      const result = await client.sendPushNotifications([
        { to: 'ExponentPushToken[user-1]', body: 'Top level error' },
      ]);

      expect(result.successfulTickets.length).toBe(0);
      expect(result.hasTransientFailures).toBe(true);
      expect(result.transientErrors[0]).toContain('Temporary Expo relay maintenance');
    });

    it('normalizes multi-recipient message objects into individual tracking tickets', async () => {
      const mockResponse: ExpoPushResponse = {
        data: [
          { status: 'ok', id: 'ticket-1' },
          { status: 'ok', id: 'ticket-2' },
        ],
      };

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      });

      const client = new ExpoPushClient({ fetchFn: mockFetch as any });

      const messages: ExpoPushMessage[] = [
        {
          to: ['ExponentPushToken[user-1]', 'ExponentPushToken[user-2]'],
          title: 'Broadcast',
          body: 'Hello team',
        },
      ];

      const result = await client.sendPushNotifications(messages);

      expect(result.totalMessages).toBe(2);
      expect(result.successfulTickets).toEqual(['ticket-1', 'ticket-2']);
      expect(result.ticketResults[0].recipientToken).toBe('ExponentPushToken[user-1]');
      expect(result.ticketResults[1].recipientToken).toBe('ExponentPushToken[user-2]');
    });
  });
});
