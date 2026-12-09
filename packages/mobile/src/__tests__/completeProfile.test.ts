/**
 * Rota Mobile — Google Profile Completion (validation + session persistence)
 * Authority: docs/integration-reports/Google-Profile-Confirmation-Progress.md
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { validateProfileName } from '../utils/validation';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
  saveSessionMetadata,
  loadStoredSession,
  savePendingInviteToken,
  loadPendingInviteToken,
  StoredUserProfile,
} from '../services/sessionStorage';

describe('Google Profile Completion — name validation', () => {
  it('rejects empty and whitespace-only names', () => {
    expect(validateProfileName('', 'First Name').valid).toBe(false);
    expect(validateProfileName('   ', 'First Name').valid).toBe(false);
    expect(validateProfileName('  \t\n ', 'Last Name').valid).toBe(false);
  });

  it('accepts hyphens, apostrophes, spaces, and Unicode characters', () => {
    expect(validateProfileName('Jean-Luc', 'First Name').valid).toBe(true);
    expect(validateProfileName("D'Aubigné", 'Last Name').valid).toBe(true);
    expect(validateProfileName('José', 'First Name').valid).toBe(true);
    expect(validateProfileName('Mary Jane', 'First Name').valid).toBe(true);
  });

  it('rejects over-length names', () => {
    expect(validateProfileName('A'.repeat(61), 'First Name').valid).toBe(false);
  });

  it('trims surrounding whitespace before validating length', () => {
    expect(validateProfileName('  Ada  ', 'First Name').valid).toBe(true);
  });
});

describe('Google Profile Completion — session persistence', () => {
  beforeEach(() => {
    setSecureStoreDriver(createInMemorySecureDriver());
  });

  afterEach(() => {
    setSecureStoreDriver(null);
  });

  const incompleteUser: StoredUserProfile = {
    id: 'u-google',
    email: 'ada@example.com',
    displayName: '',
    emailVerified: true,
    profileComplete: false,
  };

  it('persists and restores an incomplete profile so confirmation resumes after restart', async () => {
    await saveSessionMetadata({ user: incompleteUser, teams: [], activeTeamId: null });
    const stored = await loadStoredSession();
    expect(stored.user?.profileComplete).toBe(false);
    expect(stored.user?.displayName).toBe('');
  });

  it('preserves a pending invitation while restoring an incomplete profile', async () => {
    const inviteToken = 'team-invite.secretTokenForProfileCompletion';
    await saveSessionMetadata({ user: incompleteUser, teams: [], activeTeamId: null });
    await savePendingInviteToken(inviteToken);

    const [stored, pendingInvite] = await Promise.all([
      loadStoredSession(),
      loadPendingInviteToken(),
    ]);

    // Session restoration must keep the user gated on profile completion while
    // retaining the invitation intent for the post-completion resume step.
    expect(stored.user?.profileComplete).toBe(false);
    expect(stored.user?.displayName).toBe('');
    expect(pendingInvite).toBe(inviteToken);
  });

  it('defaults pre-feature stored sessions (missing flag) to complete', async () => {
    const driver = createInMemorySecureDriver();
    // Simulate a session written before profileComplete existed.
    await driver.setItem(
      'rota.auth.userProfile',
      JSON.stringify({
        id: 'u-legacy',
        email: 'legacy@example.com',
        displayName: 'Legacy Owner',
        emailVerified: true,
      })
    );
    setSecureStoreDriver(driver);

    const stored = await loadStoredSession();
    expect(stored.user?.profileComplete).toBe(true);
  });
});
