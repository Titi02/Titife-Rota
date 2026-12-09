# BUG-039 - Gmail API Email Delivery: Progress

**Status:** Approved reduced scope - **code implemented, live send accepted/delivered (Owner-confirmed), header auth evidence pending**.  
**Last updated:** 2026-12-06  
**Plan:** [BUG-039-Email-Delivery-Plan.md](./BUG-039-Email-Delivery-Plan.md) | **Verification:** [BUG-039-Verification.md](./BUG-039-Verification.md)

## Scope (approved)
- **Gmail API active** transactional provider (`gmail.send`, HTTPS). **Resend retained** optional (`EMAIL_PROVIDER=resend`).
- Dedicated Gmail account + separate Google Cloud project/client; Personal mode (not External Testing).
- **No** auto-fallback, no SMTP, no domain, no DB migration, no paid services, no Google sign-in/mobile changes. Credentials server-side only.

## Configuration gate
- Confirmed by Owner + local checks: dedicated account, separate project, Gmail API enabled, `gmail.send` only, Web OAuth client, refresh token stored in gitignored root `.env`, refresh-token exchange succeeded (HTTP 200, `expires_in=3599`, no secrets shown).

## Implementation (done)
- `packages/server/src/config/env.ts` - Gmail provider/env config + timeout validation.
- `packages/server/src/modules/auth/email.service.ts` - `GmailApiEmailDispatcher` (OAuth refresh + Gmail `users/me/messages/send`, MIME base64url) + retained `ResendEmailDispatcher`; default Gmail API; no fallback; no auto-retry on ambiguous send.
- `packages/server/src/modules/teams/teams.service.ts` - provider-neutral unconfigured-email message.
- `packages/server/src/__tests__/email.service.test.ts` - Gmail send/failure/factory tests.
- `.env.example` - placeholder config docs.

## Verification
- Typecheck: **PASS** (`npm run -w @rota/server typecheck`).
- Email tests: **PASS** (21/21, incl. lazy env-load-order regression). Env tests: **PASS** (17/17).
- Auth + team-invite consumer tests: **PASS** (`auth.test.ts` + `team-management.test.ts`, 61/61).
- Safe refresh connectivity: **PASS** (HTTP 200, access token present, no token shown).
- **Live controlled send (Gmail API provider): PASS (accepted)** — to `muyibatosho@gmail.com`, Gmail API HTTP 200, message ID `1a248c7a1c5dcaef` (thread same), sender masked `s***@gmail.com` (authorized Gmail sender). Owner confirmed inbox delivery.
- SPF/DKIM/DMARC: **not retrievable via API** with `gmail.send`-only scope; requires inbox “Show original”/`Authentication-Results` header capture.
- Full regression suite (`npm run test`): **PASS** (86 files, 1551 tests, 0 failed, 0 skipped).

## INT-7 runtime issue + fix (2026-12-06)
- Observed on Resend OTP (INT-7): backend logged `[AUTH_EMAIL_DISPATCH_FAILED]` `EMAIL_NOT_CONFIGURED` (no Gmail API call / no `[EMAIL_DISPATCH_OK]`). New OTP token was created; send failed after.
- **Root cause:** `defaultEmailDispatcher` was constructed at module-import time, but `server.ts` imports app/routes before loading `.env`; Gmail env vars were unavailable at construction.
- **Fix (approved):** added `LazyEmailDispatcher` (resolves real dispatcher on first use, after env load). Default remains lazy. Gmail API remains default/active; Resend remains explicit optional (`EMAIL_PROVIDER=resend`); no fallback, no retry-policy change, no OTP/DB/credential changes.
- **Consumers checked:** auth verification/resend, password reset, Google-account notice (`auth.service.ts`) and team invitation dispatch (`teams.service.ts`) all use default dispatcher — covered by lazy init.
- Backend restarted on `:3000` with fixed code and observable logs.

## Blockers / next
- Retry INT-7 Resend OTP / registration verification and confirm `[EMAIL_DISPATCH_OK]` + inbox delivery.
- Capture SPF/DKIM/DMARC header evidence from delivered message for sign-off.