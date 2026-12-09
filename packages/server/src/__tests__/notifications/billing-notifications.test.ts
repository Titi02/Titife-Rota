import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationService } from '../../modules/notifications/notification.service.js';

describe('Billing Notification Intent Pipeline (PRD Section 6.3 & Safeguard 5)', () => {
  let service: NotificationService;
  let mockTx: any;
  let intentStore: Map<string, any>;

  beforeEach(() => {
    intentStore = new Map();

    mockTx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
        // Values in template: id, teamId, recipientUserId, category, type, urgent, dedupeKey, scheduledFor, payloadJson
        const [
          id,
          teamId,
          recipientUserId,
          category,
          type,
          urgent,
          dedupeKey,
          scheduledFor,
          payloadJson,
        ] = values;

        if (intentStore.has(dedupeKey)) {
          // Conflict: return empty rows to simulate DO NOTHING
          return [];
        }

        const row = {
          id,
          teamId,
          recipientUserId,
          category,
          type,
          urgent,
          dedupeKey,
          status: 'PENDING',
          scheduledFor,
          sentAt: null,
          attempts: 0,
          expoTicketIds: [],
          payload: JSON.parse(payloadJson),
          error: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        intentStore.set(dedupeKey, row);
        return [row];
      }),
      notificationLog: {
        findUnique: vi.fn(async ({ where }: { where: { dedupeKey: string } }) => {
          return intentStore.get(where.dedupeKey) ?? null;
        }),
      },
    };

    service = new NotificationService({
      now: () => new Date('2026-11-27T12:00:00.000Z'),
    });
  });

  it('records BILLING_PAYMENT_SUCCESS with non-urgent status and deterministic dedupeKey', async () => {
    const res = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_PAYMENT_SUCCESS',
      payload: {
        teamId: 'team-acme',
        paymentAttemptId: 'pay-1234',
        amountCents: 5000,
        currency: 'USD',
      },
    });

    expect(res).toBeDefined();
    expect(res.category).toBe('BILLING');
    expect(res.type).toBe('BILLING_PAYMENT_SUCCESS');
    expect(res.urgent).toBe(false); // Invariant [OPEN-Q] OQ-03
    expect(res.recipientUserId).toBe('user-owner');
    expect(res.dedupeKey).toBe('billing:success:team-acme:pay-1234');
    expect(res.payload.amountCents).toBe(5000);
  });

  it('records BILLING_RENEWAL_FAILED with non-urgent status and renewal period dedupeKey', async () => {
    const res = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_RENEWAL_FAILED',
      payload: {
        teamId: 'team-acme',
        subscriptionId: 'sub-789',
        periodStart: '2026-11-27',
      },
    });

    expect(res.urgent).toBe(false);
    expect(res.dedupeKey).toBe('billing:failed:team-acme:sub-789:2026-11-27');
    expect(res.recipientUserId).toBe('user-owner');
  });

  it('records BILLING_GRACE_REMINDER with graceEndsAt dedupeKey', async () => {
    const res = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_GRACE_REMINDER',
      payload: {
        teamId: 'team-acme',
        subscriptionId: 'sub-789',
        graceEndsAt: '2026-11-30T00:00:00.000Z',
      },
    });

    expect(res.urgent).toBe(false);
    expect(res.dedupeKey).toBe('billing:grace:team-acme:sub-789:2026-11-30T00:00:00.000Z');
    expect(res.payload.title).toContain('36h Remaining');
  });

  it('records BILLING_FINAL_WARNING with non-urgent status', async () => {
    const res = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_FINAL_WARNING',
      payload: {
        teamId: 'team-acme',
        subscriptionId: 'sub-789',
        graceEndsAt: '2026-11-30T00:00:00.000Z',
      },
    });

    expect(res.urgent).toBe(false);
    expect(res.dedupeKey).toBe('billing:warning:team-acme:sub-789:2026-11-30T00:00:00.000Z');
    expect(res.payload.title).toContain('24 Hours');
  });

  it('records BILLING_RESTRICTED with restrictedAt dedupeKey', async () => {
    const res = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_RESTRICTED',
      payload: {
        teamId: 'team-acme',
        subscriptionId: 'sub-789',
        restrictedAt: '2026-12-01T00:00:00.000Z',
      },
    });

    expect(res.urgent).toBe(false);
    expect(res.dedupeKey).toBe('billing:restricted:team-acme:sub-789:2026-12-01T00:00:00.000Z');
  });

  it('deduplicates identical billing event calls safely via ON CONFLICT DO NOTHING', async () => {
    // First call inserts intent
    const first = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_PAYMENT_SUCCESS',
      payload: {
        teamId: 'team-acme',
        paymentAttemptId: 'pay-1234',
        amountCents: 5000,
      },
    });

    // Duplicate call (e.g. repeated webhook or polling attempt)
    const second = await service.recordBillingNotification(mockTx, {
      teamId: 'team-acme',
      ownerUserId: 'user-owner',
      eventType: 'BILLING_PAYMENT_SUCCESS',
      payload: {
        teamId: 'team-acme',
        paymentAttemptId: 'pay-1234',
        amountCents: 5000,
      },
    });

    // Returned record matches original; no duplicate row created
    expect(first.id).toBe(second.id);
    expect(intentStore.size).toBe(1);
  });
});
