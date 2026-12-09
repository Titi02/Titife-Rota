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
  createDeepLinkDeliveryGuard,
  extractInviteToken,
  DUPLICATE_DEEP_LINK_WINDOW_MS,
} from '../navigation/deepLinks';
import { validateInviteToken } from '../utils/validation';
import { strings } from '../strings/en';
import {
  computeNavigateTo,
  NavigationState,
  resolveAuthNavigatorTier,
} from '../navigation/navigationState';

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
        kind: 'unknown',
        path: 'magic',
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

    it('routes decommissioned magic links safely to not_found with invalid_link without authenticating', () => {
      const magicParsed = parseDeepLink('rota://magic/secret')!;
      const resolved = resolveDeepLinkForSession(magicParsed, {
        isAuthenticated: false,
        activeTeamId: null,
        activeRole: null,
      });
      expect(resolved.screen).toBe('not_found');
      expect(resolved.notFoundReason).toBe('invalid_link');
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

  describe('4. BUG-040 Regression: Cold-Start Navigation Readiness & Duplicate Deep-Link Guard', () => {
    it('queues cold-start URL until BOTH session restore finishes and NavigationContainer fires onReady', () => {
      const guard = createDeepLinkDeliveryGuard(1500);
      const url = 'rota://invite/9635fbcb-e094-4452-b804-ad1e7fd7be99.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcde';

      // Arrives during session restore (NavigationContainer not mounted yet)
      expect(
        guard.receive(url, 'initial', { isSessionRestoring: true, isNavigationReady: false }, 1000)
      ).toEqual({ action: 'queue', url });

      // Session restore finishes, but NavigationContainer has not fired onReady yet: MUST stay queued
      expect(
        guard.flush({ isSessionRestoring: false, isNavigationReady: false }, 1050)
      ).toBeNull();
      expect(guard.getPendingUrl()).toBe(url);

      // NavigationContainer fires onReady: delivers queued URL exactly once
      expect(
        guard.flush({ isSessionRestoring: false, isNavigationReady: true }, 1100)
      ).toBe(url);
      expect(guard.getPendingUrl()).toBeNull();

      // Subsequent flushes are no-ops
      expect(
        guard.flush({ isSessionRestoring: false, isNavigationReady: true }, 1150)
      ).toBeNull();
    });

    it('prevents duplicate initial URL processing and rapid initial+event double delivery, while allowing intentional reopen later', () => {
      const guard = createDeepLinkDeliveryGuard(DUPLICATE_DEEP_LINK_WINDOW_MS);
      const url = 'rota://invite/9635fbcb-e094-4452-b804-ad1e7fd7be99.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcde';
      const ready = { isSessionRestoring: false, isNavigationReady: true };

      // First initial URL delivers immediately when ready
      expect(guard.receive(url, 'initial', ready, 1000)).toEqual({ action: 'deliver', url });

      // Duplicate initial URL read is ignored
      expect(guard.receive(url, 'initial', ready, 1100)).toEqual({ action: 'ignore_duplicate' });

      // Rapid duplicate runtime 'url' event for the same launch intent is suppressed
      expect(guard.receive(url, 'event', ready, 1200)).toEqual({ action: 'ignore_duplicate' });

      // Intentional re-tap of the same link after dedup window is allowed
      expect(
        guard.receive(url, 'event', ready, 1000 + DUPLICATE_DEEP_LINK_WINDOW_MS + 100)
      ).toEqual({ action: 'deliver', url });
    });

    it('wires NavigationContainer onReady, single-mount getInitialURL, and email_verification priority in AppNavigator.tsx', () => {
      const navSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'navigation/AppNavigator.tsx'),
        'utf8'
      );
      expect(navSrc).toContain('onReady={() => setReadyTier(authTier)}');
      expect(navSrc).toContain('key={authTier}');
      expect(navSrc).toContain('createDeepLinkDeliveryGuard');
      expect(navSrc).toContain('deepLinkGuardRef.current.flush');
      expect(navSrc).toContain('ExpoLinking.useLinkingURL()');
      expect(navSrc).toContain('ExpoLinking.getLinkingURL');
      expect(navSrc).toContain('ExpoLinking.clearInitialURL');
      expect(navSrc).toContain("if (screen === 'email_verification') return 'email_verification';");
    });

    it('BUG-049: resolveAuthNavigatorTier isolates OnboardingStack from WorkspaceStack on team creation and invite acceptance', () => {
      expect(
        resolveAuthNavigatorTier({ isAuthenticated: false, profileComplete: false, hasActiveTeam: false })
      ).toBe('public');
      expect(
        resolveAuthNavigatorTier({ isAuthenticated: true, profileComplete: false, hasActiveTeam: false })
      ).toBe('profile');
      expect(
        resolveAuthNavigatorTier({ isAuthenticated: true, profileComplete: true, hasActiveTeam: false })
      ).toBe('onboarding');
      expect(
        resolveAuthNavigatorTier({ isAuthenticated: true, profileComplete: true, hasActiveTeam: true })
      ).toBe('workspace');

      const authSrc = fs.readFileSync(path.join(SRC_ROOT, 'context/AuthContext.tsx'), 'utf8');
      expect(authSrc).toContain('const hadActiveTeamBefore = Boolean(activeTeamRef.current);');
      expect(authSrc).toContain("currentScreen: 'schedule',\n      activeTab: 'schedule',");
    });

    it('accepts Expo reserved __expo_* launcher params on invite URLs while still rejecting arbitrary query params', () => {
      const sampleToken =
        '9635fbcb-e094-4452-b804-ad1e7fd7be99.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcde';

      expect(
        parseDeepLink(
          `rota://invite/${sampleToken}?__expo_url=${encodeURIComponent('http://192.168.100.19:8081')}`
        )
      ).toEqual({
        kind: 'invite',
        token: sampleToken,
      });

      expect(
        parseDeepLink(`rota://invite/${sampleToken}?__expo_disable_fab=1`)
      ).toEqual({
        kind: 'invite',
        token: sampleToken,
      });

      expect(
        extractInviteToken(
          `rota://invite/${sampleToken}?__expo_url=${encodeURIComponent('http://192.168.100.19:8081')}`
        )
      ).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });

      // Mixed non-Expo query param must still be strictly rejected
      expect(
        parseDeepLink(
          `rota://invite/${sampleToken}?__expo_url=http%3A%2F%2F192.168.100.19%3A8081&evil=1`
        )
      ).toEqual({
        kind: 'unknown',
        path: 'invite',
      });
    });
  });

  describe('5. BUG-050: Manual Invitation Link & Raw Token Extraction Across Welcome and Onboarding', () => {
    const sampleToken =
      '9635fbcb-e094-4452-b804-ad1e7fd7be99.aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abcde';

    it('extracts canonical token from full invitation URLs and raw tokens', () => {
      expect(extractInviteToken(`http://192.168.100.19:3000/i#${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`https://rota.app/i#${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`https://rota.app/i/${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`rota://invite/${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`exp://192.168.100.19:8081/--/i#${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`192.168.100.19:3000/i#${sampleToken}`)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(`  <http://192.168.100.19:3000/i#${sampleToken}>  `)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'url',
      });
      expect(extractInviteToken(sampleToken)).toEqual({
        valid: true,
        token: sampleToken,
        source: 'raw_token',
      });
    });

    it('rejects malformed inputs, non-invite URLs, and raw URLs in validateInviteToken with accurate validation errors', () => {
      expect(extractInviteToken('').valid).toBe(false);
      expect(extractInviteToken('   ').valid).toBe(false);
      expect(extractInviteToken('https://google.com').valid).toBe(false);
      expect(extractInviteToken('https://rota.app/r/reset_token_32_chars').valid).toBe(false);
      expect(extractInviteToken('rota://teams/team1/billing').valid).toBe(false);
      expect(extractInviteToken('http://192.168.100.19:3000/i#').valid).toBe(false);
      expect(extractInviteToken('http://192.168.100.19:3000/i?extra=1#team1.secret123').valid).toBe(false);
      expect(extractInviteToken('javascript:alert(1)').valid).toBe(false);
      expect(extractInviteToken('not-a-composite-token').valid).toBe(false);
      expect(extractInviteToken('http://192.168.100.19:3000/i#bad space').valid).toBe(false);

      // Direct validateInviteToken must also fail closed on unparsed URLs
      expect(validateInviteToken(`http://192.168.100.19:3000/i#${sampleToken}`).valid).toBe(false);
      expect(validateInviteToken(`rota://invite/${sampleToken}`).valid).toBe(false);
      expect(validateInviteToken(sampleToken).valid).toBe(true);
    });

    it('verifies InviteLandingScreen and OnboardingGateScreen use extractInviteToken, preserve preview-before-accept, and do not misreport validation errors as expired', () => {
      const inviteLandingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/InviteLandingScreen.tsx'),
        'utf8'
      );
      const onboardingSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/OnboardingGateScreen.tsx'),
        'utf8'
      );

      expect(inviteLandingSrc).toContain('extractInviteToken');
      expect(inviteLandingSrc).toContain("errCode === 'VALIDATION_ERROR' || res.status === 400");
      expect(inviteLandingSrc).toContain('setPreviewFailed(false)');

      expect(onboardingSrc).toContain('extractInviteToken');
      expect(onboardingSrc).toContain("navigateTo('invite_landing', { token: canonicalToken })");
      // OnboardingGateScreen must route through preview/explicit acceptance rather than silently accepting
      expect(onboardingSrc).not.toContain('acceptInvite(');

      // Strings communicate full-link and token support cleanly without em dashes
      expect(strings.inviteLanding.tokenLabel.toLowerCase()).toContain('link');
      expect(strings.onboarding.inviteTokenLabel.toLowerCase()).toContain('link');
      expect(strings.inviteLanding.entrySubtitle).not.toContain('\u2014');
      expect(strings.onboarding.joinCardBody).not.toContain('\u2014');
    });
  });

  describe('6. Preview-Only Android Cleartext Security Config Plugin (BUG-040 / INT-7)', () => {
    it('permits cleartext ONLY in preview profile for a single validated private LAN host and never in production', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const plugin = require('../../plugins/withPreviewNetworkSecurityConfig.js');

      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'preview',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
        })
      ).toBe('192.168.100.19');

      // Production MUST ALWAYS return null even if ROTA_PREVIEW_CLEARTEXT_HOST is set
      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'production',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
        })
      ).toBeNull();
      expect(
        plugin.resolvePreviewCleartextHost({
          EAS_BUILD_PROFILE: 'development',
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
        })
      ).toBeNull();
      expect(
        plugin.resolvePreviewCleartextHost({
          ROTA_PREVIEW_CLEARTEXT_HOST: '192.168.100.19',
        })
      ).toBeNull();

      // Rejects public domains, public IPs, wildcards, schemes, and ports
      expect(plugin.isValidPreviewCleartextHost('8.8.8.8')).toBe(false);
      expect(plugin.isValidPreviewCleartextHost('example.com')).toBe(false);
      expect(plugin.isValidPreviewCleartextHost('*')).toBe(false);
      expect(plugin.isValidPreviewCleartextHost('http://192.168.100.19:3000')).toBe(false);
      expect(plugin.isValidPreviewCleartextHost('192.168.100.19:3000')).toBe(false);

      // Generated XML denies cleartext globally and scopes permission to the single LAN host only
      const xml = plugin.buildNetworkSecurityConfigXml('192.168.100.19');
      expect(xml).toContain('<base-config cleartextTrafficPermitted="false" />');
      expect(xml).toContain('<domain-config cleartextTrafficPermitted="true">');
      expect(xml).toContain('<domain includeSubdomains="false">192.168.100.19</domain>');

      // Verify eas.json production profile has zero cleartext host env
      const easConfig = JSON.parse(
        fs.readFileSync(path.resolve(SRC_ROOT, '../eas.json'), 'utf8')
      );
      expect(easConfig.build.preview.android.buildType).toBe('apk');
      expect(easConfig.build.preview.env.ROTA_PREVIEW_CLEARTEXT_HOST).toBe('192.168.100.19');
      expect(easConfig.build.production.env?.ROTA_PREVIEW_CLEARTEXT_HOST).toBeUndefined();
    });

    it('configures Android release ABI filtering, R8 minification, resource shrinking, Nitro ProGuard keep rules, and Lucide subpath tree-shaking', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const optPlugin = require('../../plugins/withAndroidReleaseOptimizations.js');
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES.reactNativeArchitectures).toBe(
        'arm64-v8a,armeabi-v7a'
      );
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['android.enableMinifyInReleaseBuilds']).toBe('true');
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['android.enableShrinkResourcesInReleaseBuilds']).toBe('true');
      expect(optPlugin.ANDROID_RELEASE_GRADLE_PROPERTIES['expo.useLegacyPackaging']).toBe('true');

      const proguard = optPlugin.appendProguardRulesIdempotent('# existing\n');
      expect(proguard).toContain('-keep class com.margelo.nitro.** { *; }');
      expect(proguard).toContain('-keep class com.nitrogooglesignin.** { *; }');
      expect(proguard).toContain('-keep class androidx.credentials.** { *; }');
      // Idempotent second call must not duplicate rules
      expect(optPlugin.appendProguardRulesIdempotent(proguard)).toBe(proguard);

      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const lucidePlugin = require('../../plugins/babel-plugin-lucide-subpaths.js');
      const exportMap = lucidePlugin.loadLucideExportMap();
      expect(exportMap.get('Calendar')).toBe('calendar');
      expect(exportMap.get('CheckCircle2')).toBe('circle-check');
      expect(exportMap.get('ArrowLeftRight')).toBe('arrow-left-right');
      expect(exportMap.get('ShieldAlert')).toBe('shield-exclamation-point');
      expect(exportMap.size).toBeGreaterThan(1000);
    });
  });
});

