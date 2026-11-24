import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FlutterwaveClient, BillingError } from '../modules/billing/flutterwave.client.js';
import { envSchema } from '../config/env.js';

describe('FlutterwaveClient Test Mode Safety', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('Secret Key Validation', () => {
    it('rejects unconfigured or empty secret key with PROVIDER_CONFIG_ERROR (502)', async () => {
      const client = new FlutterwaveClient({ secretKey: '' });

      await expect(
        client.createPaymentLink({
          amountCents: 5000,
          tx_ref: 'tx-123',
          customer: { email: 'user@example.com' },
        })
      ).rejects.toMatchObject({
        code: 'PROVIDER_CONFIG_ERROR',
        status: 502,
      });

      await expect(client.verifyTransaction('tx-123')).rejects.toMatchObject({
        code: 'PROVIDER_CONFIG_ERROR',
        status: 502,
      });
    });

    it('rejects live secret keys (FLWSECK-) with LIVE_CREDENTIALS_REJECTED (500)', async () => {
      const liveKey = 'FLWSECK-e6d8a7c6b5a493827160-X';
      const client = new FlutterwaveClient({ secretKey: liveKey });

      await expect(
        client.createPaymentLink({
          amountCents: 5000,
          tx_ref: 'tx-123',
          customer: { email: 'user@example.com' },
        })
      ).rejects.toMatchObject({
        code: 'LIVE_CREDENTIALS_REJECTED',
        status: 500,
      });

      await expect(client.verifyTransaction('tx-123')).rejects.toMatchObject({
        code: 'LIVE_CREDENTIALS_REJECTED',
        status: 500,
      });
    });

    it('rejects arbitrary invalid secret keys with LIVE_CREDENTIALS_REJECTED (500)', async () => {
      const badKey = 'sk_live_1234567890abcdef';
      const client = new FlutterwaveClient({ secretKey: badKey });

      await expect(
        client.createPaymentLink({
          amountCents: 5000,
          tx_ref: 'tx-123',
          customer: { email: 'user@example.com' },
        })
      ).rejects.toMatchObject({
        code: 'LIVE_CREDENTIALS_REJECTED',
        status: 500,
      });
    });

    it('accepts properly formatted test secret keys (FLWSECK_TEST-) for checkout creation', async () => {
      const testKey = 'FLWSECK_TEST-abcdef1234567890abcdef1234567890-X';
      const client = new FlutterwaveClient({ secretKey: testKey });

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 'success',
          data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/test123' },
        }),
      } as Response);

      const res = await client.createPaymentLink({
        amountCents: 2000,
        tx_ref: 'tx-test-456',
        customer: { email: 'tester@example.com' },
      });

      expect(res.link).toBe('https://checkout.flutterwave.com/v3/hosted/pay/test123');
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://api.flutterwave.com/v3/payments',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: `Bearer ${testKey}`,
          }),
        })
      );
    });

    it('accepts properly formatted test secret keys (FLWSECK_TEST-) for transaction verification', async () => {
      const testKey = 'FLWSECK_TEST-abcdef1234567890abcdef1234567890-X';
      const client = new FlutterwaveClient({ secretKey: testKey });

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 'success',
          data: {
            id: 998877,
            tx_ref: 'tx-test-456',
            flw_ref: 'flw-ref-123',
            status: 'successful',
            amount: 20.0,
            currency: 'USD',
          },
        }),
      } as Response);

      const res = await client.verifyTransaction(998877);

      expect(res.status).toBe('success');
      expect(res.data.id).toBe(998877);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://api.flutterwave.com/v3/transactions/998877/verify',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: `Bearer ${testKey}`,
          }),
        })
      );
    });
  });

  describe('Server Environment Schema (env.ts) Test Mode Guards', () => {
    it('accepts valid FLWSECK_TEST- and FLWPUBK_TEST- credentials', () => {
      const result = envSchema.safeParse({
        PORT: '3000',
        FLW_SECRET_KEY: 'FLWSECK_TEST-111122223333444455556666-X',
        FLW_PUBLIC_KEY: 'FLWPUBK_TEST-111122223333444455556666-X',
      });

      expect(result.success).toBe(true);
    });

    it('rejects live FLWSECK- secret key in envSchema', () => {
      const result = envSchema.safeParse({
        PORT: '3000',
        FLW_SECRET_KEY: 'FLWSECK-live_key_not_allowed_in_rota-X',
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.errors[0].message).toContain('Only Flutterwave TEST MODE secret keys');
      }
    });

    it('rejects live FLWPUBK- public key in envSchema', () => {
      const result = envSchema.safeParse({
        PORT: '3000',
        FLW_PUBLIC_KEY: 'FLWPUBK-live_key_not_allowed_in_rota-X',
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.errors[0].message).toContain('Only Flutterwave TEST MODE public keys');
      }
    });

    it('accepts omitted or empty Flutterwave keys for non-billing operations', () => {
      const result = envSchema.safeParse({
        PORT: '3000',
        FLW_SECRET_KEY: '',
        FLW_PUBLIC_KEY: '',
      });

      expect(result.success).toBe(true);
    });
  });
});
