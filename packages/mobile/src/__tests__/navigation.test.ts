/**
 * Navigation Regression Tests: ScreenName Union, Flow State Transitions, and Base URL Resolver
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1
 */

import { describe, it, expect, afterEach } from 'vitest';
import { Platform } from 'react-native';
import { ScreenName } from '../context/AuthContext';
import { getApiBaseUrl } from '../services/scheduleApi';
import { Shift } from '../types/schedule';

describe('Mobile Navigation & Route State Integrity', () => {
  it('covers all PRD Phase 4 screen routes in ScreenName union', () => {
    const validScreens: ScreenName[] = [
      'welcome',
      'signin',
      'register',
      'onboarding',
      'dashboard',
      'schedule',
      'shift_detail',
    ];

    expect(validScreens).toHaveLength(7);
    validScreens.forEach((screen) => {
      expect(typeof screen).toBe('string');
    });
  });

  describe('getApiBaseUrl() Configuration Resolver', () => {
    const originalEnv = process.env.EXPO_PUBLIC_API_URL;
    const originalNodeEnv = process.env.NODE_ENV;
    const originalOS = Platform.OS;

    afterEach(() => {
      if (originalEnv !== undefined) {
        process.env.EXPO_PUBLIC_API_URL = originalEnv;
      } else {
        delete (process.env as Record<string, string | undefined>).EXPO_PUBLIC_API_URL;
      }

      if (originalNodeEnv !== undefined) {
        process.env.NODE_ENV = originalNodeEnv;
      } else {
        delete (process.env as Record<string, string | undefined>).NODE_ENV;
      }

      (Platform as any).OS = originalOS;
    });

    it('respects EXPO_PUBLIC_API_URL environment variable in development when set', () => {
      process.env.NODE_ENV = 'development';
      process.env.EXPO_PUBLIC_API_URL = 'http://192.168.1.100:3000';
      expect(getApiBaseUrl()).toBe('http://192.168.1.100:3000');
    });

    it('falls back to default localhost:3000 url when EXPO_PUBLIC_API_URL is unset on non-Android platform in development', () => {
      process.env.NODE_ENV = 'development';
      delete (process.env as Record<string, string | undefined>).EXPO_PUBLIC_API_URL;
      (Platform as any).OS = 'web';
      const baseUrl = getApiBaseUrl();
      expect(baseUrl).toBe('http://localhost:3000');
      // Ensures port 3001 is NEVER configured as default
      expect(baseUrl).not.toContain(':3001');
    });

    it('falls back to 10.0.2.2:3000 on Android platform when EXPO_PUBLIC_API_URL is unset in development', () => {
      process.env.NODE_ENV = 'development';
      delete (process.env as Record<string, string | undefined>).EXPO_PUBLIC_API_URL;
      (Platform as any).OS = 'android';
      const baseUrl = getApiBaseUrl();
      expect(baseUrl).toBe('http://10.0.2.2:3000');
      expect(baseUrl).not.toContain(':3001');
    });

    it('throws fatal configuration error in production when EXPO_PUBLIC_API_URL is missing or empty', () => {
      process.env.NODE_ENV = 'production';
      delete (process.env as Record<string, string | undefined>).EXPO_PUBLIC_API_URL;
      expect(() => getApiBaseUrl()).toThrow(/In production mode, EXPO_PUBLIC_API_URL must be configured/);

      process.env.EXPO_PUBLIC_API_URL = '';
      expect(() => getApiBaseUrl()).toThrow(/In production mode, EXPO_PUBLIC_API_URL must be configured/);

      process.env.EXPO_PUBLIC_API_URL = '   ';
      expect(() => getApiBaseUrl()).toThrow(/In production mode, EXPO_PUBLIC_API_URL must be configured/);
    });

    it('throws fatal configuration error in production when EXPO_PUBLIC_API_URL uses unencrypted http://', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'http://api.rota.com';
      expect(() => getApiBaseUrl()).toThrow(/must be configured and use the https:\/\/ protocol/);
    });

    it('accepts and returns secure https:// URL in production', () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPO_PUBLIC_API_URL = 'https://api.rota.com';
      expect(getApiBaseUrl()).toBe('https://api.rota.com');
    });
  });

  describe('Shift Navigation Payload Contract', () => {
    it('constructs a valid Shift payload suitable for ShiftDetail navigation', () => {
      const sampleShift: Shift = {
        id: 'shift-nav-123',
        teamId: 'team-nav-456',
        assigneeUserId: 'user-789',
        assigneeName: 'Jane Doe',
        role: 'STAFF',
        startsAt: '2026-10-26T09:00:00Z',
        endsAt: '2026-10-26T17:00:00Z',
        title: 'Floor Supervisor',
        notes: 'Hand over registers at 17:00.',
        station: 'Main Floor',
        version: 1,
      };

      expect(sampleShift.id).toBe('shift-nav-123');
      expect(sampleShift.teamId).toBe('team-nav-456');
      expect(sampleShift.role).toBe('STAFF');
      expect(sampleShift.version).toBe(1);
    });
  });
});
