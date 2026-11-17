/**
 * Rota Server — HTTPS Enforcement & Proxy Trust Integration Tests
 * Authority: Security Remediation Plan Section 2.1
 * Verifies application-level HTTPS enforcement, trusted proxy header handling,
 * health-check bypass, and development preservation.
 */

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';

describe('Production HTTPS Enforcement & Proxy Trust Boundary', () => {
  describe('Direct Unencrypted Access in Production (trustProxy = false)', () => {
    it('rejects direct unencrypted HTTP requests with 403 HTTPS_REQUIRED', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: 'false' });

      const res = await request(app)
        .post('/v1/auth/login')
        .send({ email: 'user@example.com', password: 'Password123!' });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('HTTPS_REQUIRED');
      expect(res.body.message).toContain('HTTPS is required in production mode');
    });

    it('rejects spoofed X-Forwarded-Proto headers when proxy trust is disabled (TRUST_PROXY=false)', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: 'false' });

      // Direct client attempts to forge X-Forwarded-Proto: https over raw HTTP
      const res = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-Proto', 'https')
        .send({ email: 'user@example.com', password: 'Password123!' });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('HTTPS_REQUIRED');
    });
  });

  describe('Configured Reverse Proxy in Production (trustProxy = 1)', () => {
    it('admits requests arriving with X-Forwarded-Proto: https from trusted proxy hop', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: '1' });

      const res = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-Proto', 'https')
        .send({}); // Invalid body triggers 400 validation, proving it passed HTTPS guard

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects requests arriving with X-Forwarded-Proto: http even when trustProxy is enabled', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: '1' });

      const res = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-Proto', 'http')
        .send({ email: 'user@example.com', password: 'Password123!' });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('HTTPS_REQUIRED');
    });
  });

  describe('Internal Container Health Check Exemption', () => {
    it('allows /healthz and /readyz over unencrypted HTTP in production without 403', async () => {
      const app = createApp({ nodeEnv: 'production', trustProxy: 'false' });

      const healthRes = await request(app).get('/healthz');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.status).toBe('ok');

      const readyRes = await request(app).get('/readyz');
      // Ready returns 200 or 503 depending on database connection, but NEVER 403 HTTPS_REQUIRED
      expect([200, 503]).toContain(readyRes.status);
      expect(readyRes.status).not.toBe(403);
    });
  });

  describe('Development Mode Preservation', () => {
    it('allows unencrypted HTTP requests on port 3000 when NODE_ENV is development', async () => {
      const app = createApp({ nodeEnv: 'development', trustProxy: 'false' });

      const res = await request(app)
        .post('/v1/auth/login')
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });
  });
});
