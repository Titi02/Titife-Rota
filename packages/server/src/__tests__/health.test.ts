import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { loadEnv } from '../config/env.js';

describe('GET /healthz', () => {
  it('returns HTTP 200 with status ok and valid ISO timestamp in memory', async () => {
    const app = createApp();
    const response = await request(app).get('/healthz');

    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty('status', 'ok');
    expect(response.body).toHaveProperty('timestamp');
    expect(new Date(response.body.timestamp).toISOString()).toBe(response.body.timestamp);
  });
});

describe('Port policy environment validator', () => {
  it('defaults PORT to 3000 when unspecified', () => {
    const env = loadEnv({});
    expect(env.PORT).toBe(3000);
  });

  it('allows valid override ports', () => {
    const env = loadEnv({ PORT: '3005' });
    expect(env.PORT).toBe(3005);
  });

  it('rejects PORT 3001 explicitly before binding', () => {
    expect(() => loadEnv({ PORT: '3001' })).toThrow(/Port 3001 is reserved/);
  });

  it('rejects invalid port numbers', () => {
    expect(() => loadEnv({ PORT: '99999' })).toThrow(/valid TCP port number/);
    expect(() => loadEnv({ PORT: '-1' })).toThrow(/valid TCP port number/);
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/valid TCP port number/);
  });
});
