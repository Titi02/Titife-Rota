# BUG-039 — Gmail API Setup (Personal Mode)

**Purpose:** Zero-cost path for Rota transactional email. No domain, no verification, no 7-day token expiry.
**Status:** Step 1 pending. No code changes. INT-7 paused.

## Why the current project is blocked

- It is **External → Testing**. Publishing to production now requires App Domain fields:
  home page, privacy policy, Terms of Service, plus a Search Console-verified domain.
- An existing **External project cannot be switched to Personal mode**.

## Fix

Create a **new Personal mode project** via:

`https://console.cloud.google.com/auth/overview/personal`

Personal mode:
- Binds only to the Google account that creates it.
- Needs no verification, no domain, no branding publish.
- Is **not** subject to the 7-day Testing refresh-token expiry.

## Step 1 (do only this)

Sign in to Google Cloud Console with the **dedicated Gmail sender account**, and confirm the top-right avatar shows that account.

Reply “confirmed” (or the address). Do not create the project/client yet.

## Next steps (after confirmation)

1. Open the Personal mode onboarding link above.
2. Create the new project (`personal-mode-app` or named for Rota).
3. Application type: **Web application**.
4. Authorized redirect URI: `http://localhost:8085/oauth2callback`.
5. Leave “Use this client for an AI-powered agent” unchecked.
6. Save Client ID/secret securely; do not share the secret.
7. Enable the Gmail API in the new project if not auto-enabled.
8. Authorize once, store the refresh token server-side, verify one refresh.

## Hard constraints

- No code, config, dependency, database, or test changes until the configuration gate is confirmed.
- Only `https://www.googleapis.com/auth/gmail.send`.
- All credentials server-side. Never in chat, logs, or the mobile bundle.
