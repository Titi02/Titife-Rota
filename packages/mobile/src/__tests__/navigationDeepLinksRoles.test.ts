/**
 * Rota Mobile, Role Normalization, Deep Linking & Phase 2 Onboarding/Nav Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-017, FR-020, Section 12.1-12.3
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  normalizeRole,
  tryNormalizeRole,
  isOwnerRole,
  isManagerOrOwnerRole,
  isStaffRole,
  normalizeTeamAccessState,
  accessStateToBannerStatus,
} from '../utils/roles';
import {
  parseDeepLink,
  resolveDeepLinkForSession,
  sanitizeUrlForLogs,
} from '../navigation/deepLinks';
import { computeNavigateTo, NavigationState } from '../navigation/navigationState';

const SRC_ROOT = path.resolve(__dirname, '..');

describe('Phase 2: Shared Role Normalization, RBAC & Deep Linking', () => {
  describe('1. @rota/shared Role Normalization & RBAC Visibility', () => {
    it('normalizes both DB uppercase and API title-case roles accurately', () => {
      expect(normalizeRole('OWNER')).toBe('Owner');
      expect(normalizeRole('Owner')).toBe('Owner');
      expect(normalizeRole('owner')).toBe('Owner');

      expect(normalizeRole('MANAGER')).toBe('Manager');
      expect(normalizeRole('Manager')).toBe('Manager');

      expect(normalizeRole('STAFF')).toBe('Staff');
      expect(normalizeRole('Staff')).toBe('Staff');
    });

    it('fails closed on unrecognized roles without silent default elevation', () => {
      expect(() => normalizeRole('ADMIN')).toThrow();
      expect(() => normalizeRole('')).toThrow();
      expect(tryNormalizeRole('SUPERUSER')).toBeNull();
      expect(tryNormalizeRole(null)).toBeNull();
    });

    it('evaluates Owner, Manager, and Staff capability guards uniformly across casing formats', () => {
      expect(isOwnerRole('Owner')).toBe(true);
      expect(isOwnerRole('OWNER')).toBe(true);
      expect(isOwnerRole('Manager')).toBe(false);
      expect(isOwnerRole('STAFF')).toBe(false);

      expect(isManagerOrOwnerRole('Owner')).toBe(true);
      expect(isManagerOrOwnerRole('MANAGER')).toBe(true);
      expect(isManagerOrOwnerRole('Staff')).toBe(false);

      expect(isStaffRole('Staff')).toBe(true);
      expect(isStaffRole('STAFF')).toBe(true);
      expect(isStaffRole('Manager')).toBe(false);
    });

    it('maps server Team accessState accurately to RestrictedBanner states', () => {
      expect(normalizeTeamAccessState('NO_SUBSCRIPTION')).toBe('NO_SUBSCRIPTION');
      expect(normalizeTeamAccessState('RESTRICTED')).toBe('RESTRICTED');
      expect(normalizeTeamAccessState('GRACE')).toBe('GRACE');
      expect(normalizeTeamAccessState('ACTIVE')).toBe('ACTIVE');

      expect(accessStateToBannerStatus('NO_SUBSCRIPTION')).toBe('no_subscription');
      expect(accessStateToBannerStatus('RESTRICTED')).toBe('restricted');
      expect(accessStateToBannerStatus('GRACE')).toBe('grace');
      expect(accessStateToBannerStatus('ACTIVE')).toBe('active');
    });
  });

  describe('2. PRD Section 12.3 Deep-Link Parsing, Token Hygiene & Auth-State Routing', () => {
    it('parses all supported rota:// and HTTPS redirect paths', () => {
      expect(parseDeepLink('rota://invite/team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('https://rota.app/i/team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('https://rota.app/i#team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('http://localhost:3000/i#team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('https://rota.app/i/#team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('https://rota.app/i#token=team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });
      expect(parseDeepLink('exp://192.168.1.10:8081/--/i#team1.secretABC')).toEqual({
        kind: 'invite',
        token: 'team1.secretABC',
      });

      expect(parseDeepLink('rota://verify-email/ev_1234567890')).toEqual({
        kind: 'verify_email',
        token: 'ev_1234567890',
      });

      expect(parseDeepLink('rota://reset-password/reset_tok_32')).toEqual({
        kind: 'reset_password',
        token: 'reset_tok_32',
      });
      expect(parseDeepLink('https://rota.app/r/reset_tok_32')).toEqual({
        kind: 'reset_password',
        token: 'reset_tok_32',
      });

      expect(parseDeepLink('rota://magic/ml_secret_token_never_logged')).toEqual({
        kind: 'magic_link',
      });

      expect(parseDeepLink('rota://billing/return?ref=rota_tx_999')).toEqual({
        kind: 'checkout_return',
        reference: 'rota_tx_999',
      });

      expect(parseDeepLink('rota://teams/team-a/shifts/shift-1')).toEqual({
        kind: 'shift_detail',
        teamId: 'team-a',
        shiftId: 'shift-1',
      });

      expect(parseDeepLink('rota://teams/team-a/swaps/swap-2')).toEqual({
        kind: 'swap_detail',
        teamId: 'team-a',
        swapId: 'swap-2',
      });

      expect(parseDeepLink('rota://teams/team-a/billing')).toEqual({
        kind: 'billing',
        teamId: 'team-a',
      });
    });

    it('sanitizes raw secret tokens from logged URLs (PRD Section 12.3)', () => {
      const sanitizedMagic = sanitizeUrlForLogs('rota://magic/super_secret_token_123');
      expect(sanitizedMagic).not.toContain('super_secret_token_123');
      expect(sanitizedMagic).toContain('[REDACTED]');

      const sanitizedInvite = sanitizeUrlForLogs('rota://invite/team1.secretPart');
      expect(sanitizedInvite).not.toContain('secretPart');
      expect(sanitizedInvite).toContain('[REDACTED]');

      const sanitizedHttpsReset = sanitizeUrlForLogs('https://rota.app/r/reset_secret_987');
      expect(sanitizedHttpsReset).not.toContain('reset_secret_987');
      expect(sanitizedHttpsReset).toContain('[REDACTED]');

      const sanitizedFragmentInvite = sanitizeUrlForLogs('https://rota.app/i#tok123.secret_frag');
      expect(sanitizedFragmentInvite).toBe('https://rota.app/i#[REDACTED]');
      expect(sanitizedFragmentInvite).not.toContain('secret_frag');

      const sanitizedQueryAndFrag = sanitizeUrlForLogs(
        'https://rota.app/i?token=leaked_query_tok&foo=longsecret#frag_secret_123'
      );
      expect(sanitizedQueryAndFrag).not.toContain('leaked_query_tok');
      expect(sanitizedQueryAndFrag).not.toContain('longsecret');
      expect(sanitizedQueryAndFrag).not.toContain('frag_secret_123');
      expect(sanitizedQueryAndFrag).toContain('token=[REDACTED]');
      expect(sanitizedQueryAndFrag).toContain('#[REDACTED]');

      expect(sanitizeUrlForLogs('javascript:alert(1)')).toBe('[invalid-url]');
      expect(sanitizeUrlForLogs('not a valid url with_secret_token_999')).toBe('[invalid-url]');
    });

    it('safely rejects malformed, malicious, and unsupported invite URLs without exposing tokens', () => {
      expect(parseDeepLink('javascript:alert(1)')).toEqual({
        kind: 'unknown',
        path: 'unsupported-scheme',
      });
      expect(parseDeepLink('https://rota.app/i#<script>alert(1)</script>')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i#%E0%A4%A')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i#short')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i#')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i/%E0%A4%A')).toEqual({
        kind: 'unknown',
        path: 'malformed',
      });
      expect(parseDeepLink('https://rota.app/i/tok123.sec/extra')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i?query=unexpected#tok123.secretABC')).toEqual({
        kind: 'unknown',
        path: 'i',
      });
      expect(parseDeepLink('https://rota.app/i/tok123.secretABC#extraFrag')).toEqual({
        kind: 'unknown',
        path: 'i',
      });

      const unparseable = parseDeepLink('not a url secret_tok_should_never_leak');
      expect(unparseable).toEqual({
        kind: 'unknown',
        path: 'invalid-url',
      });
      expect(JSON.stringify(unparseable)).not.toContain('secret_tok_should_never_leak');
    });

    it('permits access to invite_landing and email_verification while already signed in', () => {
      const inviteParsed = parseDeepLink('rota://invite/team1.token999')!;
      const resolvedInvite = resolveDeepLinkForSession(inviteParsed, {
        isAuthenticated: true,
        activeTeamId: 'team-1',
        activeRole: 'Staff',
      });
      expect(resolvedInvite.screen).toBe('invite_landing');
      expect(resolvedInvite.token).toBe('team1.token999');
      expect(resolvedInvite.persistPendingInvite).toBe('team1.token999');

      const verifyParsed = parseDeepLink('rota://verify-email/ev_token999')!;
      const resolvedVerify = resolveDeepLinkForSession(verifyParsed, {
        isAuthenticated: true,
        activeTeamId: null,
        activeRole: null,
      });
      expect(resolvedVerify.screen).toBe('email_verification');
      expect(resolvedVerify.token).toBe('ev_token999');
    });

    it('enforces team membership & Owner-only RBAC on billing/team deep links -> NoAccessNotFoundScreen', () => {
      const shiftOtherTeam = parseDeepLink('rota://teams/other-team/shifts/s1')!;
      const crossTeamRes = resolveDeepLinkForSession(shiftOtherTeam, {
        isAuthenticated: true,
        activeTeamId: 'team-a',
        activeRole: 'Owner',
        memberTeamIds: ['team-a'],
      });
      expect(crossTeamRes.screen).toBe('not_found');
      expect(crossTeamRes.notFoundReason).toBe('no_access');

      const billingLink = parseDeepLink('rota://teams/team-a/billing')!;
      const managerBilling = resolveDeepLinkForSession(billingLink, {
        isAuthenticated: true,
        activeTeamId: 'team-a',
        activeRole: 'Manager',
        memberTeamIds: ['team-a'],
      });
      expect(managerBilling.screen).toBe('not_found');
      expect(managerBilling.notFoundReason).toBe('forbidden');

      const ownerBilling = resolveDeepLinkForSession(billingLink, {
        isAuthenticated: true,
        activeTeamId: 'team-a',
        activeRole: 'Owner',
        memberTeamIds: ['team-a'],
      });
      expect(ownerBilling.screen).toBe('billing');
    });

    it('routes magic links safely to not_found with magic_link_disabled without simulating auth', () => {
      const magicParsed = parseDeepLink('rota://magic/secret')!;
      const resolved = resolveDeepLinkForSession(magicParsed, {
        isAuthenticated: false,
        activeTeamId: null,
        activeRole: null,
      });
      expect(resolved.screen).toBe('not_found');
      expect(resolved.notFoundReason).toBe('magic_link_disabled');
    });

    it('supports dedicated create_team route transition inside authenticated onboarding flow', () => {
      const startState: NavigationState = {
        currentScreen: 'onboarding',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: true,
      };
      const next = computeNavigateTo(startState, 'create_team');
      expect(next.currentScreen).toBe('create_team');
      expect(next.history).toEqual(['onboarding']);
    });
  });

  describe('3. Onboarding & Auth Integrity Verification (No Fake Stubs or Category Chips)', () => {
    it('ensures OnboardingGateScreen removes unapproved category chips and fake setTimeout stubs', () => {
      const onboardingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/OnboardingGateScreen.tsx'),
        'utf8'
      );
      expect(onboardingSrc).not.toContain('Restaurant / Cafe');
      expect(onboardingSrc).not.toContain('CATEGORIES');
      expect(onboardingSrc).not.toContain('createTeamLocal');
      expect(onboardingSrc).not.toContain('setTimeout');
    });

    it('ensures GoogleSignInButton keeps unconfigured state honest with zero setTimeout simulation', () => {
      const googleBtnSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/auth/GoogleSignInButton.tsx'),
        'utf8'
      );
      expect(googleBtnSrc).not.toContain('setTimeout');
      // Copy lives in src/strings/en.ts (REDESIGN_HANDOFF.md section 1.4); the button must use it.
      expect(googleBtnSrc).toContain('strings.google.unavailableMessage');
      const stringsSrc = fs.readFileSync(path.join(SRC_ROOT, 'strings/en.ts'), 'utf8');
      expect(stringsSrc).toContain('pending OAuth configuration');
    });

    it('ensures CreateTeamScreen & NoAccessNotFoundScreen exist and AppNavigator wires BackHandler + Linking', () => {
      expect(fs.existsSync(path.join(SRC_ROOT, 'screens/CreateTeamScreen.tsx'))).toBe(true);
      expect(fs.existsSync(path.join(SRC_ROOT, 'screens/NoAccessNotFoundScreen.tsx'))).toBe(true);

      const navSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'navigation/AppNavigator.tsx'),
        'utf8'
      );
      expect(navSrc).toContain('BackHandler.addEventListener');
      expect(navSrc).toContain('ExpoLinking');
      expect(navSrc).toContain('OwnerOnlyGuard');
      expect(navSrc).toContain('BottomTabBar');
      expect(navSrc).not.toContain('Switch Team / Onboarding Gate');
    });
  });
});

