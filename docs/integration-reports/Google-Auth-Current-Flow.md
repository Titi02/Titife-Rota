# Google Authentication — Current User Journey Inspection

**Date:** 2026-12-01 · **Status:** READ-ONLY — no changes made. Awaiting approval.

## Key Findings

1. **Google names are stored automatically.** `auth.service.ts:429` stores `displayName: claims.name` (Google `name` claim, with an email-prefix fallback in `google.service.ts:362–366`). This is the single line to change.
2. **No profile-completion screen, no name edit, no name endpoint.** Settings shows `displayName` read-only (`strings/en.ts:966`).
3. **Single name field.** `User.displayName String` — no `firstName`/`lastName`, no completion flag.
4. **Post-auth routing is already gated** on `emailVerified` → invite → active team. A "profile not complete" gate slots cleanly into `applyAuthenticatedSession` (`AuthContext.tsx:840`).

## Journey Answers

| # | Question | Answer |
|---|---|---|
| 1 | New user, "Continue with Google" (Create Account) | Auto-provisions → **OnboardingGateScreen** |
| 2 | Unregistered user, "Sign in with Google" | Same path → **OnboardingGateScreen** |
| 3 | Screen after Google auth | **OnboardingGateScreen** (no team) / **ScheduleScreen** (has team). No profile screen |
| 4 | Where names come from | Google `name` claim (email-prefix / "Rota User" fallback) |
| 5 | Google provides no name | Server substitutes email local-part; never empty |
| 6 | Google names stored automatically? | **Yes** — `displayName: claims.name` |
| 7 | Can users edit names? | **No** — read-only; no endpoint |
| 8 | Returning Google user, no team | OnboardingGateScreen |
| 9 | Returning Google user, with team | ScheduleScreen |
| 10 | New Google user via Manager/Staff invite | Invite preserved through auth → InviteLandingScreen → consumed on accept; membership gets Google name |
| 11 | Reusable profile screen/form/endpoint? | **None** |
| 12 | Implementable without migration? | Yes, with caveats (§Schema) |

## Name Validation

Server `registerSchema.displayName` is permissive (trim, 2–60). Mobile `validateFullName`/`validateName` reject `-`, `'`, and Unicode — **cannot be reused**; a permissive first/last validator is needed on both client and server.

## Schema — Is a Migration Needed?

- **Option A (recommended):** add `User.profileCompletedAt DateTime?`. New Google users: `displayName = ''`, `profileCompletedAt = null`. One additive Directory migration + backfill the 1 existing Google account.
- **Option B (no migration):** `displayName = ''` sentinel means "incomplete". Works but overloads the field.

Keep names in a single `displayName` (combine "First Last"); first/last split is UI-only.

## Recommended Integration

1. **Backend:** create Google users with `displayName = ''` (never Google name); return `profileComplete` in session + `/v1/me`; add `PATCH /v1/me/profile` (`{ firstName, lastName }` → `displayName`, `profileCompletedAt`).
2. **Mobile:** new `CompleteProfileScreen` + a `complete_profile` tier before Onboarding/Workspace; branch on `!user.profileComplete` in `applyAuthenticatedSession` (before the invite branch); add `profileComplete` to `StoredUserProfile`; block deep links/API while incomplete.

## Decisions Required

1. **Option A** (`profileCompletedAt` migration) vs **Option B** (no migration)?
2. If A: approve migration + backfill for the existing Google account.
3. Approve `PATCH /v1/me/profile` contract.

No changes made; INT-7 not started.
