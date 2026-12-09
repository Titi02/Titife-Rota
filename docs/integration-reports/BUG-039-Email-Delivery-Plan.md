# BUG-039 — External Email Delivery: Investigation & Implementation Plan

**Status:** APPROVED — reduced scope; configuration phase. **No code implementation has started.**  
**Date:** 2026-12-02  
**Scope:** Resolve Rota's inability to deliver transactional email to arbitrary external recipients (BUG-039) before INT-7 physical testing.  
**Execution mode:** The investigation phase was read-only. **No application source, configuration, database, dependency, account, domain, or provider changes were made during the investigation.** No test emails were sent. No purchases were made. INT-7 remains paused.

> **Approved reduced scope (2026-12-02).** The Owner approved **Gmail API as the active email provider**, with Resend retained for future use, environment-switchable provider selection, a dedicated Gmail account, a separate Google Cloud project, and only the `gmail.send` scope. The OAuth app must **not** be in External → Testing, so the seven-day Testing-mode refresh-token expiry does not apply; initial authorization and token refresh must succeed. Longer-term token reliability is tracked separately and does **not** block implementation or INT-7. The following plan options are **not approved**: Brevo, Gmail SMTP, domain registration, automatic provider fallback, and new database migrations. The Gmail API path in Section 5.5 is now the active path; the Resend + Brevo recommendation is retained only as background/optional future context. Configuration must be confirmed before code implementation; INT-7 remains gated on delivery verification and explicit approval.

---

## 1. Executive Summary

### 1.1 Root cause

Rota currently sends all transactional email through Resend using the shared sandbox sender `onboarding@resend.dev`. Resend only permits that sender to deliver to the email address registered on the Resend account. Every other recipient is rejected with Resend's 403 “You can only send testing emails to your own email address” response, which the backend maps to `UNVERIFIED_DOMAIN_RESTRICTION`.

The application code is not the primary defect. The defect is a **missing verified sending domain**. No amount of retry, queue, or provider-fallback logic can fix delivery from `onboarding@resend.dev` to an arbitrary invitee.

### 1.2 What this plan recommends

1. **Secure a domain that Rota controls** and verify it with the email provider. The cheapest reliable option is any domain the Owner already owns; if none exists, the best zero-cost candidates are **DigitalPlat** (`*.dpdns.org`) with external nameservers, then **EU.org** with delegated nameservers. FreeDNS, is-a.dev, js.org, and Freenom are not recommended for production transactional email; pp.ua is conditional on completing its registrar/SMS process (reasons in Section 4).
2. **Use HTTPS email APIs, not SMTP, on the planned $0 Render host.** Render Free definitively blocks outbound ports `25`, `465`, and `587`. Resend, Brevo, and the **Gmail API** all use HTTPS on `443` and are compatible. Gmail SMTP is only viable locally or on a non-Render host.
3. **Gmail API is the only Gmail option that works on Render Free, but it is not the recommended primary sender.** The Gmail API can send from a personal Gmail account to arbitrary external recipients without a custom domain, but the sender is `@gmail.com`, the personal-account cap is about 500 emails/day, OAuth/verification and refresh-token lifecycle add operational risk, and there is no provider idempotency key. Treat it as a **time-boxed no-domain bridge** for INT-7 at most, not as Rota's production transactional-email architecture (Section 5.5).
4. **Add a provider abstraction behind the existing `EmailDispatcher` interface** so Rota can run Resend-only, Brevo-only, Gmail API-only, Gmail SMTP-only (local/VPS), or a primary/fallback pair, with per-task routing.
5. **Fallback only on definitive pre-delivery failures.** Timeouts and other ambiguous outcomes must never trigger a second provider, because the first provider may have delivered. This is the core rule that prevents duplicate sends. Resend's 24-hour `Idempotency-Key` adds a second layer of protection; the Gmail API has no equivalent, so its duplicate protection depends entirely on Rota's ledger and this rule.
6. **Do not change OTP generation, template content, storage, retries, or security semantics.** The refactor is additive and preserves all current caller behavior.

### 1.3 What remains unresolved until verification

A free subdomain is not automatically accepted by Resend or Brevo. Resend explicitly says it sends from “a domain you own (i.e., not a shared or public domain),” and Brevo says it authenticates only domains “you or your business own and control.” A free subdomain may be classified as shared/public, may have poor shared-suffix reputation, or may be removed by the provider. **The free-domain route must pass the verification gate in Section 4.5 before BUG-039 can be declared resolved.**

If no free domain passes that gate, the only fully reliable options are:

- use a domain the Owner already owns; or
- approve a low-cost domain (typically a few USD per year), which is outside the current $0 constraint; or
- keep the documented link-invite workaround and explicitly accept that email invites to arbitrary recipients remain unavailable.

This plan does not pretend otherwise.

The Gmail API changes the shape of this trade-off but not the conclusion. It can **avoid domain registration entirely** by sending from a personal Gmail account over HTTPS, which is the fastest zero-cost way to reach arbitrary external recipients. However, it substitutes a domain problem for an OAuth and account-lifecycle problem: the app must be verified or placed in Personal mode, the refresh token must survive unattended operation, the sender identity is `@gmail.com`, and the Gmail account remains subject to Google's sending limits and program policies. **Gmail API is therefore a bridge, not a replacement for a verified-domain transactional provider.** The full comparison is in Section 5.5.

---

## 2. Current Implementation — Findings

### 2.1 Dispatcher and templates

`packages/server/src/modules/auth/email.service.ts` is the single email module.

| Item | Current state |
|---|---|
| Public interface | `EmailDispatcher` with `isConfigured` and four methods: `sendVerificationEmail`, `sendPasswordResetEmail`, `sendGoogleAccountNotice`, `sendTeamInviteEmail`. |
| Production implementation | `ResendEmailDispatcher` — Resend SDK, branded HTML + plain-text templates, 2 inline attempts with a 400 ms delay. |
| Unconfigured implementation | `UnconfiguredEmailDispatcher` — throws `EmailDeliveryError('EMAIL_NOT_CONFIGURED', ..., 503)`. |
| Test/offline implementation | `MockEmailDispatcher` — records payloads in memory. |
| Factory | `createDefaultEmailDispatcher()` selects Mock for `NODE_ENV=test` or `MOCK_EMAIL=true`; otherwise requires a non-placeholder `RESEND_API_KEY`, otherwise returns `UnconfiguredEmailDispatcher`. |
| Templates | Four templates are embedded in `email.service.ts`; they include user-controlled values (`displayName`, `teamName`, `inviterName`, `inviteUrl`) interpolated without HTML escaping. |
| Provider-specific behavior | Resend error names/messages are mapped inside `sendWithRetry` to `RATE_LIMIT_EXCEEDED` (429), `UNVERIFIED_DOMAIN_RESTRICTION` (403), or `EMAIL_DELIVERY_FAILED` (502). |

### 2.2 Dispatch sites and failure semantics

| Caller | Site | Dispatch timing | Failure behavior |
|---|---|---|---|
| `auth.service.ts` — registration | ~line 305 | Awaited inline after the user and OTP challenge are created | Caught and logged as `[AUTH_EMAIL_DISPATCH_FAILED]`; registration still succeeds. |
| `auth.service.ts` — existing unverified account recovery | ~line 251 | Awaited inline after a fresh OTP challenge | Caught and logged; session is still issued. |
| `auth.service.ts` — verification resend | ~line 929 | Awaited inline inside `emailVerificationToken` flow | Caught and logged; resend response is not failed. |
| `auth.service.ts` — Google-only reset notice | ~line 974 | Awaited inline **inside the password-reset DB transaction** | Caught and logged; generic 202 preserved. |
| `auth.service.ts` — password reset OTP | ~line 1041 | Awaited inline **inside the password-reset DB transaction** | Caught and logged; generic 202 preserved. |
| `teams.service.ts` — create email invite | ~line 734 | Awaited inline after the invite is committed | Invite remains committed; throws `TeamsError('EMAIL_DELIVERY_FAILED', ..., 502)` with link/resend guidance. |
| `teams.service.ts` — resend email invite | ~line 855 | Awaited inline after the invite token is rotated | Same failure behavior as create. |
| `teams.service.ts` — pre-checks | ~lines 612, 769 | Synchronous `isConfigured` check | Throws `EMAIL_NOT_CONFIGURED` (503) with a Resend-specific message. |

### 2.3 Configuration

`packages/server/src/config/env.ts` currently defines only:

```ts
RESEND_API_KEY: z.string().optional(),
EMAIL_FROM: z.string().default('onboarding@resend.dev'),
MOCK_EMAIL: z.string().optional().transform((val) => val === 'true'),
```

`.env.example` section 8 documents the Resend limitation:

```dotenv
# Free tier: 3,000 emails/mo. Without custom domain, sending is restricted to account owner.
RESEND_API_KEY="re_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx"
# Default sandbox sender; replace if domain is verified
EMAIL_FROM="onboarding@resend.dev"
```

There is no Brevo, Gmail, SMTP, routing, fallback, timeout, or verified-domain guard configuration.

### 2.4 Retry, queue, and idempotency

- **Retry:** Two attempts inside `ResendEmailDispatcher.sendWithRetry`. 403 and 429 are not retried; other failures get one retry after 400 ms.
- **Queue:** `QUEUE_NAMES.EMAILS` exists in `packages/server/src/infra/bullmq/bullmq.types.ts` with 5 attempts and a 10 s exponential backoff, but **no email worker is registered** in `packages/server/src/worker.ts` or `queue.registry.ts`. No production code enqueues email jobs.
- **Idempotency:** No provider idempotency key is sent. A network failure after Resend accepted the request could therefore duplicate on the single in-process retry.
- **PRD divergence:** PRD Section 5.1/5.2 and Section 6.1 describe verification, reset, and invite emails as BullMQ `emails` jobs (“Never in request”, line 884). The current implementation sends inline. This is a pre-existing divergence; BUG-039 does not require changing it, but the plan preserves the option to align later.

### 2.5 Root-cause chain

```
EMAIL_FROM=onboarding@resend.dev
        │
        ▼
Resend sandbox sender → only the Resend account owner may receive
        │
        ▼
Arbitrary invitee/recipient → 403 validation_error
        │
        ▼
ResendEmailDispatcher maps to UNVERIFIED_DOMAIN_RESTRICTION (403)
        │
        ├── auth flows: caught + logged, user sees "email not received"
        └── team invite: invite committed, API returns EMAIL_DELIVERY_FAILED
```

---

## 3. Requirements the Fix Must Satisfy

| ID | Requirement | Source / rationale |
|---|---|---|
| R1 | Deliver verification OTPs, password-reset OTPs, Google-only notices, and team invitations to arbitrary external recipients. | BUG-039; PRD FR-005a, FR-012/013, FR-022; J-2. |
| R2 | Work on the planned $0 hosting stack and survive Render's outbound SMTP block by using HTTPS APIs. | `docs/FREE_TIER_DEPLOYMENT_PLAN.md`; Render Free docs. |
| R3 | Support Resend-only, Brevo-only, Gmail API-only, Gmail SMTP-only (local/VPS), and primary/fallback combinations, selectable per email task by environment variable. | User requirement. |
| R4 | Never duplicate a send when a provider outcome is ambiguous; never silently swallow a definitive failure. | Project idempotency and delivery-integrity invariants. |
| R5 | Preserve existing OTP generation, hashing, expiry, cooldowns, anti-enumeration, templates, deep links, and response codes. | Auth regression safety. |
| R6 | Preserve existing retry/backoff behavior and the `EMAILS` queue design; do not introduce unbounded retries. | PRD Section 6; current tests. |
| R7 | Keep all provider credentials server-side; no mobile bundle secrets; no OTP/token/PII leakage in logs. | NFR-010, PRD Section 9, AR-38. |
| R8 | Fail fast at startup on an obviously unusable production configuration (e.g., `onboarding@resend.dev`). | Prevent BUG-039 recurrence. |
| R9 | Keep the refactor independently reviewable and reversible; no live migration without approval and backup. | Project governance. |
| R10 | Produce reproducible evidence for INT-7: DNS records, provider verification, delivered-message IDs, header authentication results, and test counts. | Section 22 traceability. |
| R11 | If Gmail API is used, keep its OAuth client and consent configuration separate from Rota's Google sign-in, and request only `https://www.googleapis.com/auth/gmail.send`. | User requirement; least privilege. |
| R12 | State explicitly whether a custom domain is required for the chosen path, or whether a `@gmail.com` sender is acceptable. | Product/brand decision; avoids hiding a trade-off. |

---

## 4. Free Domain Options — Comparison

### 4.1 Evaluation method and hard gates

Only providers with official documentation were considered. Each candidate was assessed against these gates:

1. **DNS control:** can Rota publish `TXT`, `MX`, `CNAME`, and (ideally) delegate nameservers?
2. **Provider acceptance:** is the suffix likely to be accepted by Resend/Brevo as a domain Rota “owns and controls”?
3. **Approval time:** can it be obtained before INT-7 without an unpredictable wait?
4. **Policy:** does the provider permit legitimate transactional email from a small commercial app?
5. **Continuity:** will the domain remain under Rota's control long enough to be a production sender?
6. **Reputation:** is the shared suffix likely to trigger spam filters or provider abuse controls?

A candidate that fails gate 1, 2, or 4 is not usable regardless of price. A candidate that fails gate 3 is not usable for the immediate INT-7 unblock.

### 4.2 Comparison table

| Provider | What Rota gets | Cost | DNS control | Approval / lead time | Commercial & email policy | Resend fit | Brevo fit | Verdict |
|---|---|---|---|---|---|---|---|---|
| **EU.org** | A subdomain such as `rota.eu.org` or `rota.xx.eu.org`, with delegated nameservers | Free | Full control via Rota's own nameservers; TXT/MX/CNAME supported | Human review; official guidance says “a few days,” but community reports in 2026 range from days to months, with some registrations apparently stalled | Non-profit/individual focus; **small commercial sites accepted only as a “very last resort”**; compliance with RFCs; no spam/phishing | Likely accepted if delegated and verified, but the commercial-use policy is a poor fit | Likely accepted, same caveat | **Technically strong, operationally unreliable.** Use only if already approved or willing to wait indefinitely. |
| **DigitalPlat Domains** (`dpdns.org`, `us.kg`, `qzz.io`, `xx.kg`, `qd.je`) | A free public subdomain, e.g. `rota.dpdns.org` | Free | Explicitly supports **external nameservers** (“bring your own DNS”); records can be managed at Cloudflare or another DNS host | Free registration with automated signals + human review; exact lead time not guaranteed | AUP prohibits spam, bulk messaging abuse, phishing, and evasion; **legitimate transactional email is not prohibited**, but the suffix is shared and abuse-sensitive | Must verify: Resend may classify the namespace as shared/public; DNS verification itself should work | Must verify: Brevo may accept the delegated subdomain if records are published | **Best free candidate, conditional on the Section 4.5 gates.** |
| **FreeDNS** (`afraid.org`) | A shared public or private subdomain | Free | Record editor with TXT/MX; TTL typically 3600 s | Instant | Shared domains are not guaranteed, can disappear, and the operator recommends owning a domain for long-term email; shared-domain records have visibility restrictions | Technically possible, but continuity and reputation risk | Same | **Not recommended for production.** Acceptable only as a throwaway test. |
| **is-a.dev** | A subdomain via GitHub pull request | Free | Supports A/AAAA/CAA/CNAME/DS/MX/SRV/TLSA/TXT/URL; `NS` delegation only in restricted, case-by-case situations | GitHub PR review; hours to days, no SLA | Intended for developer portfolios and non-commercial software projects; root subdomains must be non-commercial; commercial product use is outside the intended purpose | Technically possible | Technically possible | **Not recommended.** Policy mismatch for a commercial scheduling app. |
| **js.org** | A subdomain for a JavaScript project | Free | DNS managed by the project; MX/TXT not the intended use | GitHub PR; often within 24 hours | Must be a JavaScript project with reasonable content; not a general commercial domain | Technically possible | Technically possible | **Not recommended.** Rota is not a JS-project showcase. |
| **pp.ua** | A real registrable `*.pp.ua` domain via an accredited registrar | Free domain; registrar may charge admin fees | Full DNS control after delegation | Registration + SMS activation; unverified domains are deleted after 5 days | Ukrainian registry rules; not a simple DNS-only free subdomain | Technically suitable | Technically suitable | **Conditional.** Requires SMS activation and registrar handling; more operational overhead than DigitalPlat/EU.org. |
| **Freenom** (`.tk`, `.cf`, `.gq`) | A free registrable domain | Advertised as free | Full DNS control if registration succeeds | Historically unreliable since 2023; availability and account support are inconsistent | Free domains have poor reputation; frequently blocked or filtered by mailbox providers | Likely rejected or spam-filtered | Likely rejected or spam-filtered | **Not recommended.** Too unreliable for transactional email. |

### 4.3 Provider notes and caveats

**EU.org**

- Official home: <https://nic.eu.org/>
- General policy: <https://nic.eu.org/policy.html>
- Direct-subdomain rules: <https://nic.eu.org/top-policy.html>
- Positives: free since 1996, full nameserver delegation, non-European applicants welcome, and email software must comply with RFCs (so transactional email is within scope).
- Negatives: the policy explicitly discourages small commercial sites and says they are accepted only as a “very last resort”; there is no support commitment; approval is human-reviewed and can be slow. A 2026 community thread reports waits from days to months and doubts about whether registrations are progressing: <https://www.reddit.com/r/selfhosted/comments/1ueb1po/how_long_does_it_take_to_get_approved_on_euorg/> (anecdotal, not official).
- **Conclusion:** technically the cleanest free option because Rota controls the full zone, but not dependable for an immediate INT-7 unblock.

**DigitalPlat Domains**

- Official site: <https://domain.digitalplat.org/>
- Acceptable Use Policy: <https://domain.digitalplat.org/acceptable-use-policy>
- Positives: free public namespaces, explicit external-nameserver support, company-operated abuse handling, and an AUP that targets spam/phishing rather than legitimate transactional mail. Registration is described as free with no hosting lock-in.
- Negatives: the namespace is shared, so Rota's deliverability is partly at the mercy of other registrants; “automated signals and human review” may delay or reject a brand-sensitive name; the operator can suspend a domain for abuse; Resend's “not a shared or public domain” wording creates acceptance risk.
- **Conclusion:** the best free candidate for DNS control and policy fit, but only if Resend/Brevo accept the suffix and the AUP review passes.

**FreeDNS**

- Official site: <https://freedns.afraid.org/>
- Positives: instant, free, TXT/MX records supported, large shared registry.
- Negatives: shared domains are not guaranteed to persist; the provider itself recommends owning a domain for long-term email; shared-domain reputation is poor; some records are restricted for public visibility.
- **Conclusion:** fine for a temporary smoke test, not for production OTPs or invitations.

**is-a.dev**

- Official site: <https://www.is-a.dev/>
- Docs: <https://docs.is-a.dev/>
- Positives: free, GitHub-based review, supports MX/TXT and common record types, and has mail-integration guides.
- Negatives: intended for developer/personal projects; root subdomains must be non-commercial; `NS` delegation is restricted and not available for general DNS-provider use; no SLA; a commercial app's transactional email is outside the intended use. See the FAQ: <https://docs.is-a.dev/faq/>.
- **Conclusion:** do not use for Rota production.

**js.org**

- Official site: <https://js.org/>
- Negatives: explicitly for JavaScript project pages with “reasonable content with a clear connection to JavaScript”; not a general-purpose commercial domain; DNS/email is not the intended service.
- **Conclusion:** do not use.

**pp.ua**

- Official site: <https://pp.ua/>
- Positives: a real registrable domain with full DNS control, free from the registry.
- Negatives: registration must go through an accredited registrar; an SMS confirmation code is mandatory; an unverified domain is deleted after 5 days; registrar admin fees may apply.
- **Conclusion:** viable only if the Owner is willing to complete the registrar/SMS process. Not a drop-in DNS-only option.

**Freenom**

- Official site: <https://www.freenom.com/>
- Positives: historically offered free `.tk`, `.cf`, `.gq` domains with full DNS control.
- Negatives: free registration has been unreliable for years; availability is inconsistent; the suffixes carry a poor reputation and are often filtered. Even if a domain is obtained, it is a poor sender identity.
- **Conclusion:** do not use.

**Nigeria availability.** None of the DNS-based free subdomain providers (EU.org, DigitalPlat, FreeDNS, is-a.dev, js.org) publishes a Nigeria exclusion; they are online services that Rota can administer from Nigeria, and none of the recommended candidates requires a card payment. The practical constraints are: (a) **pp.ua** requires an SMS activation code, so confirm that a Nigerian mobile number can receive the international SMS before choosing it; (b) **is-a.dev / js.org** require a GitHub pull request, which is location-independent but policy-restricted; and (c) **Freenom** is not recommended in any region because of continuity risk. The domain provider's country does not change Resend/Brevo acceptance; the suffix's reputation, the AUP, and the DNS records are what matter. Confirm the current registration flow on the provider's official page at signup time.

### 4.4 Ranking

1. **An existing domain owned by the Owner** — zero new policy risk, fastest, most reliable. This is the preferred path if available.
2. **DigitalPlat `*.dpdns.org` with external nameservers** — best free combination of DNS control and written policy fit, with acceptable speed if review is prompt; conditional on provider acceptance.
3. **EU.org with delegated nameservers** — technically strong but approval is unpredictable and commercial use is discouraged.
4. **pp.ua** — usable but operationally heavier.
5. **FreeDNS** — test-only.
6. **is-a.dev / js.org / Freenom** — not suitable for this product.

### 4.5 Verification gate before adopting any free domain

Do not declare BUG-039 resolved until all of the following are evidenced:

- [ ] The domain resolves and Rota can publish the exact records the provider requests.
- [ ] `TXT` verification record is publicly visible (`nslookup -type=TXT ...` / `dig`).
- [ ] DKIM record(s) are visible and validate.
- [ ] SPF/return-path records are visible (Resend may use an MX + TXT pair on a `send.` subdomain).
- [ ] `_dmarc` TXT record is visible and syntactically valid.
- [ ] Resend accepts the domain as **Verified** (not “pending”).
- [ ] Brevo authenticates the domain (Brevo code, DKIM, DMARC) if Brevo will be used.
- [ ] A test message to a Gmail address shows `spf=pass`, `dkim=pass`, and `dmarc=pass` in `Authentication-Results`.
- [ ] A test message to Outlook/Hotmail and Yahoo is not rejected and does not land in spam.
- [ ] The provider has not flagged the domain as shared/public or abuse-restricted.
- [ ] The free-domain provider's AUP review has not objected to transactional email.
- [ ] The domain remains resolvable after at least 72 hours (continuity check).

If any gate fails, stop and escalate before changing production configuration.

---

## 5. Email Provider Options — Comparison

### 5.1 Comparison table

| Provider | Transport | Free quota | Domain requirement | DNS records | Idempotency | Works on Render Free | Main risks | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Resend** | HTTPS API (`api.resend.com`) | 100/day, 3,000/month (verify current dashboard); 429 on quota | A verified domain Rota owns; `onboarding@resend.dev` is owner-only | DKIM TXT, SPF MX/TXT, optional DMARC | `Idempotency-Key` header, 24-hour window | **Yes** | Free-domain acceptance; quota; shared-suffix deliverability | **Primary** |
| **Brevo** | HTTPS API (`api.brevo.com/v3/smtp/email`) | 300/day forever, no card; after the daily cap, up to 1,000 transactional emails are queued | Authenticated sender domain; free-mail domains (Gmail/Yahoo) cannot be authenticated | Brevo code TXT, DKIM TXT or CNAME, DMARC TXT | `uuid` batch identifier; strict replay semantics not documented like Resend's | **Yes** | Domain authentication; free-domain acceptance; deliverability | **Fallback** |
| **Gmail API** (HTTPS) | HTTPS API (`gmail.googleapis.com`) | Standard Tier: no Google Cloud charges; personal Gmail ~500 emails/day and 500 recipients/message; API `messages.send` costs 100 quota units and is capped at 6,000 units/user/min | Sends from the authorizing Gmail account; a custom-domain From needs a verified alias or Google Workspace | Google handles SPF/DKIM/DMARC for `@gmail.com` | None; Rota ledger required | **Yes** | OAuth verification/token lifecycle; `@gmail.com` branding; ~500/day; account-suspension risk; `200` does not guarantee delivery | **No-domain bridge / optional transport; not the production primary** |
| **Gmail SMTP** | SMTP (`smtp.gmail.com`: 465 implicit TLS / 587 STARTTLS) | Personal Gmail ~500 emails/day; max 100 recipients per SMTP message | Sends from the Gmail account (or a verified “Send mail as” alias); no custom domain unless Google Workspace | SPF/DKIM handled by Google for `@gmail.com` | None comparable | **No** — Render Free blocks 465/587 | Render block; personal-account branding; abuse/suspension risk; not a transactional-email service | **Local/dev only; not production on Render** |

### 5.2 Resend

- Verified domains: <https://resend.com/docs/dashboard/domains/introduction>
- Sandbox restriction: <https://resend.com/docs/knowledge-base/403-error-resend-dev-domain>
- Quotas: <https://resend.com/docs/knowledge-base/account-quotas-and-limits>
- Idempotency: <https://resend.com/docs/dashboard/emails/idempotency-keys>
- Test addresses: <https://resend.com/docs/dashboard/emails/send-test-emails>
- Pricing reference: <https://resend.com/pricing>

Key facts:

- Resend requires a domain Rota owns and verifies. Its own wording excludes “a shared or public domain,” so a free subdomain must be validated, not assumed.
- The free tier is 100/day and 3,000/month as of the current documentation; quota exhaustion returns 429 and Resend does not queue the message.
- Idempotency keys are supported on `POST /emails` for 24 hours via the `Idempotency-Key` header; the same key with a different payload returns 409.
- Already integrated, with tests and error mapping. Lowest implementation risk.

### 5.3 Brevo

- Free plan limits: <https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan>
- Sender setup: <https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email>
- Domain authentication: <https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC>
- Domain authentication FAQ: <https://help.brevo.com/hc/en-us/articles/17286219877778-FAQs-About-domain-authentication-Brevo-code-DKIM-DMARC>
- Transactional API: <https://developers.brevo.com/reference/sendtransacemail>
- API guide: <https://developers.brevo.com/docs/send-a-transactional-email>

Key facts:

- Free forever, 300 sends/day, no credit card. After the daily cap, up to 1,000 transactional emails are held in a retry queue; beyond that they are dropped.
- Domain authentication requires a Brevo code TXT, a DKIM TXT or two CNAMEs, and a DMARC TXT. Free-mail domains such as `gmail.com` and `yahoo.com` cannot be authenticated.
- The API returns `201` with a `messageId`; the payload supports `sender`, `to`, `subject`, `htmlContent`, `textContent`, and `headers`.
- Brevo also offers SMTP, but SMTP is blocked on Render Free; use the HTTPS API there.
- Brevo documents a `uuid` batch identifier, but it is not a documented 24-hour idempotent replay guarantee equivalent to Resend's. Duplicate prevention must therefore rely primarily on Rota's own dispatch state and the “no fallback on ambiguous outcomes” rule.

### 5.4 Gmail SMTP

- SMTP settings: <https://support.google.com/a/answer/176600>
- App passwords: <https://support.google.com/accounts/answer/185833>
- Sending limits: <https://support.google.com/mail/answer/22839>
- Nodemailer SMTP: <https://nodemailer.com/smtp/>

Key facts:

- `smtp.gmail.com`, port 465 (implicit TLS) or 587 (STARTTLS). Google requires 2-Step Verification and an app password; “less secure apps” were removed.
- Personal Gmail is intended for human mail, not application transactional email; volume limits, spam controls, and account-suspension risk apply. Sending from `@gmail.com` also weakens Rota's brand and deliverability.
- **Render Free blocks outbound traffic on 25, 465, and 587** (<https://render.com/docs/free>, <https://render.com/articles/can-i-send-email-over-smtp-from-render>). A Gmail SMTP transport will time out on the planned host. Port 25 is blocked on all Render plans.
- Adding SMTP support requires the `nodemailer` dependency, which is not currently in `packages/server/package.json`. This is a new dependency and needs explicit approval.
- **Conclusion:** implement only as an optional, feature-flagged transport for local development or a non-Render host. Do not use it as the production path for the $0 deployment.

### 5.5 Gmail API (HTTPS) — the only Gmail option that works on Render Free

The Gmail API is a different transport from Gmail SMTP. It sends over HTTPS to `gmail.googleapis.com`, so it is not affected by Render Free's outbound SMTP block. It is the option to evaluate if the Owner wants to avoid domain registration entirely.

Official references:

- Gmail API overview: <https://developers.google.com/gmail/api>
- `users.messages.send`: <https://developers.google.com/gmail/api/reference/rest/v1/users.messages/send>
- Sending guide (MIME + base64url `raw`): <https://developers.google.com/workspace/gmail/api/guides/sending>
- Quotas and sending limits: <https://developers.google.com/gmail/api/reference/quota>
- Error handling (`invalid_grant`, 403/429/5xx): <https://developers.google.com/gmail/api/guides/handle-errors>
- Gmail API scopes (`gmail.send` is sensitive): <https://developers.google.com/gmail/api/auth/scopes>
- OAuth 2.0 overview and refresh-token expiry: <https://developers.google.com/identity/protocols/oauth2>
- OAuth 2.0 web-server flow: <https://developers.google.com/identity/protocols/oauth2/web-server>
- Configure OAuth consent and scope categories: <https://developers.google.com/workspace/guides/configure-oauth-consent>
- When verification is not needed (Personal mode / Limited Audience): <https://support.google.com/cloud/answer/13464323>
- Gmail sending limits (personal and Workspace): <https://support.google.com/mail/answer/22839>, <https://support.google.com/a/answer/166852>
- Gmail program policies: <https://support.google.com/mail/answer/16734397>
- Usage tiers and pricing: <https://developers.google.com/workspace/guides/quota-usage-tiers>

#### 5.5.1 Transport, authorization, and scope

- Send with `POST https://gmail.googleapis.com/gmail/v1/users/{userId}/messages/send`, using `userId=me` for the authorizing account.
- The request body carries `raw`: an RFC 2822 MIME message encoded as base64url. `To`, `Cc`, and `Bcc` are supported. HTML + plain-text bodies require a `multipart/alternative` MIME message.
- The minimum scope is `https://www.googleapis.com/auth/gmail.send` ("Send email on your behalf"). It is a **sensitive** scope, not a restricted scope, so it requires additional OAuth app verification for a public/external app but does not require the restricted-scope security assessment.
- Use a **Web application** OAuth client, `access_type=offline`, and `prompt=consent` to obtain a refresh token. Store the refresh token encrypted, server-side only. Never put the client secret or refresh token in the mobile bundle, the repository, or logs.
- **Keep this authorization separate from Rota's Google sign-in.** Use a separate Google Cloud project or at minimum a dedicated OAuth client and consent configuration. Do not reuse Rota's sign-in client, and do not request `openid`, `email`, `profile`, Gmail read/modify, or any scope beyond `gmail.send`.
- One-time consent is required from the Gmail account that will send. After that, the server refreshes access tokens without user interaction until the refresh token stops working (Section 5.5.6).

#### 5.5.2 Free usage and sending limits

- **Google Cloud cost:** the Gmail API Standard Tier is enabled by default and "usage on this tier never produces charges on a Google Cloud bill." No billing account or credit card is required for Standard Tier. Scaled Tier billing is not needed for Rota's volume and should not be enabled.
- **API rate limits:** 1,200,000 quota units/minute/project and 6,000 quota units/minute/user/project. `messages.send` costs 100 units, so one user can make about **60 send calls/minute**. This is far above Rota's needs.
- **Per-message recipient limit:** 500 recipients per message.
- **Personal Gmail daily limit:** Gmail Help states a personal account can send to no more than **500 recipients in a single email and no more than 500 emails in a day**. After hitting a limit, sending can be blocked for **1 to 24 hours**.
- **The API does not add a separate daily allowance.** Gmail API sends count against the Gmail account's normal daily sending limit and are shared with Gmail web, mobile, and SMTP clients. A Workspace trial is also 500 messages/day; a paid Workspace user is 2,000/day, but Rota is not paying for Workspace.
- **Quota errors:** daily mail limits surface as HTTP `429` ("User-rate limit exceeded (Mail sending)"), and the API may continue returning `429` for several minutes after the limit is crossed. Google explicitly warns: **"You can't assume that a 200 response means the email was successfully sent."**
- **Practical ceiling:** 500/day is likely sufficient for a small-team OTP/invite workload, but it is not a scalable transactional-email service and it is shared with any human use of the same Gmail account.

#### 5.5.3 Personal Gmail accounts and external recipients

- The Gmail API quickstart prerequisite is "a Google account with Gmail enabled"; the API is not limited to Google Workspace. A free personal `@gmail.com` account can authorize the app and send mail.
- Unlike Resend's `onboarding@resend.dev` sandbox, the Gmail API can send to **arbitrary external recipients** in `To`, `Cc`, and `Bcc`. There is no "account owner only" restriction.
- The sender is the authenticated Gmail address. Rota cannot make the From header `no-reply@rota.example` unless that address is a verified "Send mail as" alias. Establishing a custom-domain alias requires control of the domain and a verification path (typically Google Workspace or SMTP credentials for that domain), so **Gmail API avoids domain registration for delivery but not for branded sender identity**.
- Gmail's program policies prohibit spam and unsolicited commercial email, and prohibit automating the Gmail interface in a misleading or deceptive manner. Rota's verification, reset, and invitation messages are expected transactional messages, not unsolicited bulk mail, so they are within the intended use. The account is still subject to Google's abuse systems, and repeated spam complaints or high-volume sending can suspend it.
- Deliverability is handled by Google's own SPF/DKIM/DMARC for `@gmail.com`, which is generally strong, but a `@gmail.com` From address may look informal or personal to recipients. Test Gmail, Outlook/Hotmail, and Yahoo inboxes before relying on it.

#### 5.5.4 Render Free compatibility

- The Gmail API uses HTTPS on `443` to `gmail.googleapis.com` and `oauth2.googleapis.com`. Render Free allows outbound HTTPS; it only blocks SMTP ports `25`, `465`, and `587`. **The Gmail API is therefore compatible with Render Free where Gmail SMTP is not.**
- Render Free web services spin down after about 15 minutes of inactivity and have no free background worker. Gmail API calls made inline during an HTTP request will cold-start the service and complete; queued or scheduled retries still need a worker elsewhere. The Gmail API does not close that worker gap.
- Token refresh and the Gmail API round trip add latency to the request. For password reset, dispatch must be moved outside the database transaction regardless of provider (Section 10).

#### 5.5.5 OAuth configuration and verification

`gmail.send` is a sensitive scope. For an External app, Google requires additional OAuth app verification before the app can be used broadly without the unverified-app warning. The practical options are:

| Option | What it means | Verification | Refresh-token lifetime | Fit for Rota |
|---|---|---|---|---|
| **Personal mode** | The project/OAuth client is created in Personal mode; the app is restricted exclusively to the creator's Google Account. | Not required; no unverified-app warning. | Not the External+Testing 7-day case; still subject to the general expiry list in 5.5.6. | **Best technical fit if Rota's own Gmail is the only Google user.** One-time, cannot be shared or converted later; confirm eligibility and policy fit before committing. |
| **External + Testing** | Personal Gmail uses External user type; Rota's Gmail is added as a test user. | Not required, but only test users can authorize. | **7 days**, because `gmail.send` is not one of the basic `userinfo.email`/`userinfo.profile`/`openid` scopes. | **Not viable for unattended production.** Fine for a one-off spike or local test. |
| **External + In production, unverified / Limited Audience** | App is published out of Testing but has not completed sensitive-scope verification; users may see the unverified-app warning and the app is capped at fewer than 100 users. | Verification not completed. | The 7-day rule is specific to External + Testing; publishing to production moves the app out of that case. Confirm the console state before relying on it. | **Possible bridge**, but the unverified warning and Limited Audience rules must be accepted. |
| **External + Verified** | Full sensitive-scope OAuth verification is completed. | Required; review can take days to weeks and needs privacy policy, scope justification, and a demo. | Normal production lifetime, subject to 5.5.6. | **Most compliant long-term Gmail option**, but not "zero-effort" and still not a transactional-email provider. |

Configuration rules:

- Keep the Gmail API OAuth client and consent screen **separate** from Rota's Google sign-in client. A separate Google Cloud project is the cleanest isolation.
- Request only `https://www.googleapis.com/auth/gmail.send`. Do not request `gmail.readonly`, `gmail.modify`, `gmail.compose`, `mail.google.com`, or identity scopes.
- Add the production callback URL to the OAuth client's authorized redirect URIs. For a one-time authorization, a localhost or temporary callback is acceptable if the client is a Web application type and the URI is registered exactly.
- Store the refresh token in the server secret store or an encrypted database column. Log only a token fingerprint/status, never the token.
- Record the consent-screen state (Personal / Testing / Production / Verified), the authorized Gmail address, the granted scope, and the token issue time as Phase 0 evidence.

#### 5.5.6 Refresh-token expiry and unattended delivery

Google documents that a refresh token may stop working for any of these reasons:

- the user revoked the app's access;
- the refresh token was unused for six months;
- the user changed passwords and the refresh token contains Gmail scopes;
- the account exceeded the maximum number of live refresh tokens (100 per Google Account per OAuth client ID; creating a new one can invalidate the oldest without warning);
- the user granted time-based access and it expired;
- an administrator set a requested service to Restricted (`admin_policy_enforced`);
- the account was deleted or disabled.

In addition, an **External** app with publishing status **Testing** receives a refresh token that expires in **7 days** unless the only scopes are `userinfo.email`, `userinfo.profile`, and `openid`. `gmail.send` is not in that subset, so a Testing app cannot provide unattended delivery beyond a week.

**Approved configuration note:** Rota will not use External → Testing. The consent screen must be **Personal mode** or **External → In production** (with the unverified-app/Limited Audience trade-off if applicable). The configuration gate verifies the consent-screen state, a successful initial authorization, and at least one successful token refresh. A seven-day soak is **not** a gate; longer-term token health is recorded separately without blocking implementation or INT-7.

When a refresh fails, the token endpoint returns `invalid_grant`. The only fix is a new interactive consent flow. Until someone completes it, all Gmail API sends fail. This is the core operational weakness of the Gmail API compared with an API-key provider:

- **Resend/Brevo:** a static API key; rotation is deliberate and can be staged.
- **Gmail API:** a user-delegated refresh token; it can be invalidated by user action, password change, policy, or disuse, and recovery requires a human with access to the Gmail account.

Google's OAuth guidance also warns against using user credentials for long-running server-to-server jobs where session-control policies can expire the session. That warning is specifically about Google Cloud organizations, but the underlying principle applies: a user refresh token is not a durable server credential.

**Verdict on unattended delivery:** the Gmail API can be reliable for a single-instance MVP if (a) the app is in Personal mode or otherwise out of External+Testing, (b) the refresh token is stored durably and backed up, (c) `invalid_grant` raises an alert and a documented re-authorization runbook exists, and (d) the Gmail account is dedicated to Rota and not used for human mail. It is still materially less reliable than a transactional provider API key and has no SLA.

#### 5.5.7 Integration alongside Resend

The Gmail API can be added as a transport behind the same `EmailDispatcher` router, but it is not a drop-in equivalent:

- **No documented idempotency key.** Resend's `Idempotency-Key` protects the in-process retry for 24 hours. The Gmail API has no comparable request-level key. Duplicate prevention must come from Rota's dispatch ledger and the "never fallback or retry on an ambiguous outcome" rule.
- **`200` means accepted, not delivered.** Store the returned Gmail message `id` as an acceptance reference, not as proof of inbox placement. Because Gmail can continue returning `429` after the daily limit is crossed, a `200` followed by a later limit error does not prove the earlier message was delivered.
- **Token manager required.** Cache the access token until shortly before `expires_in`, refresh with the stored refresh token, and translate `invalid_grant` into a distinct `EMAIL_REAUTH_REQUIRED` state that alerts operators and does not auto-retry.
- **MIME builder required.** Build a `multipart/alternative` message with both plain text and HTML, base64url-encode it, enforce CR/LF header-injection guards, and handle non-ASCII display names/subjects with RFC 2047 encoding. Either implement a small internal builder (no new dependency) or reuse `nodemailer`'s `MailComposer` if the SMTP phase is approved.
- **Routing modes:** Gmail API can be primary, fallback, or per-task. For a no-domain bridge, it is primary for all four tasks and Resend is not configured. For a mixed setup, it can be the fallback for tasks where Resend returns a definitive failure; it must never be called after an ambiguous Resend outcome.
- **Do not use Gmail API as a silent fallback for every Resend error.** A Gmail fallback that fires on quota exhaustion or a transient provider error can produce a second copy if the first provider actually accepted the message. The Section 6.4 classifier still governs.

#### 5.5.8 Can a custom domain be avoided entirely?

**For delivery, yes. For sender identity, no.**

- A personal Gmail account can authorize the Gmail API and send to arbitrary external recipients without Rota owning any domain or publishing any DNS record. That is a genuine zero-domain path.
- The From address is the Gmail account (`something@gmail.com`). If Rota wants `no-reply@rota...`, it must own/control that domain and establish a verified alias or use Google Workspace. Gmail API does not bypass domain ownership for a branded sender.
- Therefore, "avoid the domain entirely" is a **product decision**, not just a technical one: accept a Gmail sender identity and Google's account policies, or keep the branded-domain requirement and use a transactional provider.

#### 5.5.9 Comparison: Gmail API vs DigitalPlat + Resend

| Criterion | Gmail API (personal Gmail) | DigitalPlat + Resend |
|---|---|---|
| Upfront cost | $0 | $0 |
| Domain / DNS work | None | Free subdomain registration + TXT/MX/DKIM/DMARC records |
| Setup time | OAuth client + consent + one-time authorization (hours); verification if required (days–weeks) | Domain review/registration + DNS propagation + provider verification (hours–days, uncertain) |
| Sender identity | `@gmail.com` | Branded `no-reply@rota.dpdns.org` |
| Daily volume | ~500 emails/day (personal Gmail) | 100/day, 3,000/month (Resend free tier) |
| Recipients per message | 500 | Resend API limit (confirm current dashboard) |
| Deliverability | Google-authenticated; personal-mail reputation; may look informal | Dedicated domain with SPF/DKIM/DMARC; shared-suffix reputation risk |
| Render Free | HTTPS `443`; compatible | HTTPS `443`; compatible |
| OAuth / token operations | Refresh token, consent screen, re-authorization, 7-day Testing expiry | Static API key; no OAuth |
| Duplicate protection | No provider idempotency key; ledger required | `Idempotency-Key` for 24 hours; ledger |
| Reliability / SLA | No SLA; account suspension; token expiry; `200` ≠ delivered | Transactional provider; quota limits; domain continuity risk |
| Policy risk | Gmail program policies; commercial mail from a personal Gmail | Resend AUP; free-subdomain acceptance |
| Ongoing maintenance | Token monitoring and re-authorization runbook | DNS/domain continuity and provider dashboard |
| Best use | Fast no-domain bridge, local/dev, emergency fallback | Production transactional sender |

**Recommendation.**

- **For the simplest reliable zero-cost production path, keep a verified domain + Resend.** If the Owner already owns a domain, use it. If not, DigitalPlat + Resend is the best $0 candidate, conditional on the Section 4.5 gate.
- **Gmail API is the simplest no-domain unblock, not the simplest reliable production sender.** Use it only as a time-boxed INT-7 bridge if the Owner accepts a `@gmail.com` sender, ~500/day, OAuth/token operations, no provider idempotency, and Google account-policy risk. Plan the migration to a verified domain + Resend before public launch.
- **Do not replace Resend with Gmail API.** The existing Resend integration, error mapping, and idempotency support are worth keeping; the missing piece is the verified domain, not the provider.
- **Do not use Gmail SMTP on Render.** If Gmail is chosen, use the API, not SMTP.

**Bottom line for the Owner.**

- **If INT-7 must be unblocked immediately and a `@gmail.com` sender is acceptable:** use the Gmail API in Personal mode with a dedicated Gmail account. It is the fewest-step, zero-domain path. Accept the ~500/day cap, token monitoring, no provider idempotency, and the migration debt.
- **If Rota needs a production-grade sender and the Owner can wait for domain verification:** use an existing domain (or DigitalPlat if none exists) + Resend, with Brevo as fallback. This is the simplest **reliable** zero-cost path and the recommended end state.
- **Do not conflate the two:** the Gmail API bridge does not remove the need for the domain + Resend migration before public launch.

### 5.6 Hosting compatibility

| Host | Outbound SMTP 25/465/587 | HTTPS email API | Implication |
|---|---|---|---|
| Render Free web service | **Blocked** | Allowed | Use Resend, Brevo, or the Gmail API over HTTPS. Gmail SMTP is not viable. |
| Render paid instance | 465/587 allowed; 25 blocked | Allowed | SMTP becomes possible at $7+/month, outside the $0 plan. Gmail API remains the simpler Gmail option. |
| Railway Free/Hobby | SMTP disabled/restricted | Allowed | Same conclusion: use HTTPS APIs, including the Gmail API if Gmail is chosen. |
| Local development | Allowed (subject to ISP) | Allowed | Gmail SMTP is acceptable for local smoke tests; Gmail API is also available. |
| VPS / non-blocked host | Usually allowed | Allowed | Gmail SMTP is technically possible but still not recommended for production transactional mail. |

### 5.7 Provider recommendation

- **Production on Render Free, with a verified domain:** Resend primary + Brevo fallback, both over HTTPS.
- **Production on Render Free, with no domain and an accepted `@gmail.com` sender:** Gmail API over HTTPS as a time-boxed bridge, then migrate to the verified-domain path.
- **Local development:** `MOCK_EMAIL=true` by default; optionally Gmail SMTP (or Gmail API) for a real-inbox smoke test.
- **Why this ranking:** independent infrastructure (a Resend outage/quota issue does not take Brevo down), both are $0, both support the same verified domain, and Resend's idempotency keys give the strongest duplicate protection. Brevo's 300/day cap is a useful second pool. The Gmail API is the only Gmail transport that works on Render Free, but its `@gmail.com` sender, 500/day account cap, OAuth-token fragility, and lack of idempotency make it a bridge rather than the production target.

---

## 6. Recommended Architecture

### 6.1 Principles

1. **Keep the public `EmailDispatcher` contract.** Callers continue to call four methods and receive a single success/failure. The router is an implementation detail.
2. **Render templates once, provider-agnostically.** Templates and subject lines must not be duplicated per provider.
3. **Route by task, not by global provider only.** Verification, reset, notice, and invite can each choose a primary and share a fallback.
4. **Definitive-only fallback.** A second provider is attempted only when the first provider definitively did **not** accept the message.
5. **One logical email, one idempotency key.** The key is stable across retries for the same logical send and changes when a new OTP/invite is legitimately created.
6. **No secrets, OTPs, or raw provider bodies in logs.** Keep the existing sanitized error-code approach.
7. **Backward compatible.** Resend-only behavior and existing tests remain valid; dual-provider behavior is additive.

### 6.2 Component diagram

```
auth.service.ts / teams.service.ts
        │
        │  EmailDispatcher (unchanged public interface)
        ▼
RoutedEmailDispatcher
        ├── task routing (VERIFICATION / PASSWORD_RESET / TEAM_INVITE / GOOGLE_NOTICE)
        ├── retry policy (bounded, idempotency-key aware)
        ├── definitive-vs-ambiguous classifier
        ├── fallback controller
        └── optional OutboundEmail ledger
                │
                ├── ResendTransport   (HTTPS, Idempotency-Key)
                ├── BrevoTransport    (HTTPS, api-key)
                ├── GmailApiTransport (HTTPS, OAuth gmail.send, no idempotency key)
                └── GmailSmtpTransport (SMTP, feature-flagged, local/VPS only)
```

Proposed new files under `packages/server/src/modules/email/`:

- `email.types.ts` — `EmailTask`, `RenderedEmail`, `EmailDispatchContext`, `EmailTransport`, `EmailProviderName`.
- `email.templates.ts` — pure template renderers extracted from `email.service.ts`.
- `email.errors.ts` — `EmailTransportError`, failure classification, provider error mapping.
- `email.mime.ts` — RFC 2822 / `multipart/alternative` builder and base64url encoder for Gmail API (no new dependency), or an adapter over `nodemailer`'s `MailComposer` if that dependency is approved.
- `transports/resend.transport.ts`
- `transports/brevo.transport.ts`
- `transports/gmail-api.transport.ts` (optional phase; HTTPS, OAuth)
- `transports/gmail-api.token.ts` (optional phase; access-token cache, refresh, `invalid_grant` handling)
- `transports/gmail-smtp.transport.ts` (optional phase)
- `email.router.ts` — routing, retry, fallback, logging.
- `email.ledger.ts` — optional durable/in-memory dedupe.
- `email.factory.ts` — composition and provider selection.

`packages/server/src/modules/auth/email.service.ts` remains the import surface for backward compatibility, re-exporting the types and dispatcher classes.

### 6.3 Per-task routing

Each logical task resolves to an ordered provider list:

```
route(task) = [taskOverride(task) ?? primary] + [fallback (if enabled and different)]
```

Examples:

| Task | `EMAIL_ROUTE_*` | Primary | Fallback | Result |
|---|---|---|---|---|
| Verification | unset | Resend | Brevo | Resend → Brevo on definitive failure |
| Password reset | unset | Resend | Brevo | Resend → Brevo on definitive failure |
| Team invite | `brevo` | Brevo | Resend | Brevo → Resend on definitive failure |
| Google notice | `gmail_api` | Gmail API | none | Gmail API only (no-domain bridge) |
| Local smoke test | `gmail_smtp` | Gmail SMTP | none | Gmail SMTP only (local/VPS) |

Supported deployment modes:

| Mode | Configuration | Behavior |
|---|---|---|
| Resend-only | `EMAIL_PROVIDER_PRIMARY=resend`, no fallback | All tasks use Resend. Existing behavior preserved. |
| Brevo-only | `EMAIL_PROVIDER_PRIMARY=brevo` | All tasks use Brevo. |
| Gmail API-only | `EMAIL_PROVIDER_PRIMARY=gmail_api` | All tasks use the Gmail API. **Only valid with a working OAuth refresh token; no-domain bridge.** |
| Gmail SMTP-only | `EMAIL_PROVIDER_PRIMARY=gmail_smtp` | All tasks use Gmail SMTP. **Only valid locally or on a host with SMTP egress.** |
| Resend + Brevo | `primary=resend`, `fallback=brevo` | Fallback on definitive failure. |
| Resend + Gmail API | `primary=resend`, `fallback=gmail_api` | Fallback on definitive failure; Render-compatible. |
| Gmail API + Resend | `primary=gmail_api`, `fallback=resend` | Gmail API first; Resend on definitive failure. |
| Resend + Gmail SMTP | `primary=resend`, `fallback=gmail_smtp` | Local/dev only; not viable on Render Free. |
| Per-task split | `EMAIL_ROUTE_INVITE=brevo`, `EMAIL_ROUTE_VERIFICATION=resend` | Each task uses its routed provider; fallback still applies. |
| Mock | `MOCK_EMAIL=true` or `NODE_ENV=test` | No external send. |

### 6.4 Failure classification and fallback state machine

The classifier is the safety-critical part. A wrong “fallback” decision can send the same OTP twice.

| Provider outcome | Example | Classification | Fallback allowed? | Retry allowed? |
|---|---|---|---|---|
| Validation / bad recipient | HTTP 400, invalid email | `DEFINITIVE` | Yes | No |
| Authentication / invalid key | HTTP 401, `authError` | `DEFINITIVE` | Yes | No |
| Gmail refresh token invalid/revoked | Token endpoint `invalid_grant` | `DEFINITIVE` for this provider; **requires re-authorization**, not a resend | Yes (to another provider that can send) | No; surface `EMAIL_REAUTH_REQUIRED` and alert |
| Unverified domain / sender not allowed | HTTP 403, “own email address”, `sender_not_valid` | `DEFINITIVE` | Yes (to a provider that can send) | No |
| Gmail daily limit / user rate limit | HTTP 403 `dailyLimitExceeded`, `rateLimitExceeded`, `userRateLimitExceeded`; HTTP 429 mail-sending limit | `DEFINITIVE` (not accepted) | Yes (to another provider) | No retry storm; respect backoff/`Retry-After` if known |
| Quota / rate limit before acceptance | HTTP 429 | `DEFINITIVE` | Yes | No (or respect `Retry-After` later) |
| Provider unavailable before request acceptance | DNS failure, connection refused, TLS handshake failure | `DEFINITIVE` | Yes | One bounded retry |
| Provider 5xx with a structured rejection and no message ID | HTTP 500/502/503 with error body, Gmail `backendError` | `DEFINITIVE` **only if the provider guarantees no acceptance**; otherwise `AMBIGUOUS` | Conditional | Conditional |
| Gmail `200 OK` then later `429` | Gmail accepted the request but the account was at its daily limit | `ACCEPTED_NOT_DELIVERED`; do not resend on the same account | No automatic fallback until reconciled | No |
| Timeout after the request was sent | Socket timeout, `ETIMEDOUT`, no response | `AMBIGUOUS` | **No** | No automatic retry |
| Connection reset after request body was written | `ECONNRESET` mid-flight | `AMBIGUOUS` | **No** | No |
| Unknown provider error | Unrecognized shape | `AMBIGUOUS` | **No** | No |
| Concurrent idempotent request | HTTP 409 `concurrent_idempotent_requests` | In-flight / suppressed | No | No (retry later only after the original resolves) |
| Idempotency payload conflict | HTTP 409 `invalid_idempotent_request` | Configuration/logic defect: the same key was reused with a different payload | No | No; surface `EMAIL_IDEMPOTENCY_CONFLICT` and alert |

State machine for one logical email:

```
START
  │
  ├─ ledger/dedupe hit (SENT or in-flight) ──► SUPPRESSED_DUPLICATE (return success)
  │
  ├─ primary attempt
  │     ├─ success ──────────────────────────► SENT_ACCEPTED
  │     │     └─ Gmail API: store message id; a later 429 means reconcile, not resend
  │     ├─ DEFINITIVE failure
  │     │     ├─ fallback configured ────────► secondary attempt
  │     │     │     ├─ success ──────────────► SENT_ACCEPTED (provider=secondary)
  │     │     │     ├─ DEFINITIVE ───────────► FAILED_DEFINITIVE
  │     │     │     └─ AMBIGUOUS ────────────► FAILED_AMBIGUOUS (no further sends)
  │     │     └─ no fallback ────────────────► FAILED_DEFINITIVE
  │     ├─ Gmail `invalid_grant` ────────────► FAILED_REAUTH_REQUIRED (alert; no auto-retry)
  │     └─ AMBIGUOUS failure ────────────────► FAILED_AMBIGUOUS (no fallback, no retry)
  │
  └─ done
```

**Critical rule:** an ambiguous primary outcome is a terminal state for automatic handling. The email may have been delivered. A manual reconciliation path (provider dashboard/message ID) is required before any resend. For the Gmail API, `SENT_ACCEPTED` means Google accepted the send request, not that the message reached the inbox; Google explicitly warns that a `200` response does not guarantee successful delivery.

### 6.5 Duplicate prevention and idempotency

Three layers, in order:

1. **Logical key from the caller.** Every dispatch receives a stable `dedupeKey` derived from the entity that authorizes the email:

   | Task | Suggested key | Why it is stable |
   |---|---|---|
   | Verification | `verify:<userId>:<challengeId>` | A new resend creates a new `challengeId`, so a new OTP is a new email. |
   | Password reset | `reset:<userId>:<challengeId>` | A new request creates a new challenge. |
   | Google-only notice | `google-notice:<userId>:<challengeId>` | The current code creates a dummy challenge per request; behavior is preserved. |
   | Team invite | `invite:<inviteId>:<expiresAtEpoch>` | A resend rotates the token/expiry, so a legitimate resend gets a new key. |

   The key is hashed before logging/storage; the raw email address and OTP are never part of the key.

2. **Provider idempotency.** Pass the same key as Resend's `Idempotency-Key` header on every attempt. This makes the existing in-process retry safe for 24 hours. Brevo's API has no documented equivalent, and the Gmail API has no documented idempotency key at all; therefore neither Brevo nor Gmail API may auto-retry an ambiguous outcome. Their duplicate protection depends on the ledger and the definitive-only fallback rule.

3. **Dispatch ledger (recommended).** A durable record of `dedupeKey` → status prevents duplicate sends across process restarts and concurrent requests. If a database migration is not approved, use a bounded in-memory single-flight map (5–10 minute TTL) as a reduced guarantee; this is acceptable only because the Render Free deployment is a single instance, but it does not survive restarts.

### 6.6 Optional ledger schema (directory database)

Email is global user/team data, so the ledger belongs in the **directory** database, not a shard.

```prisma
enum OutboundEmailStatus {
  PENDING
  SENT_ACCEPTED
  FAILED_DEFINITIVE
  FAILED_AMBIGUOUS
  FAILED_REAUTH_REQUIRED
}

enum OutboundEmailTask {
  VERIFICATION
  PASSWORD_RESET
  TEAM_INVITE
  GOOGLE_NOTICE
}

model OutboundEmail {
  id                String              @id @default(uuid())
  dedupeKey         String              @unique
  task              OutboundEmailTask
  recipientHash     String              // HMAC/SHA-256; never the raw address
  recipientDomain   String              // e.g. "gmail.com" for diagnostics
  provider          String              // resend | brevo | gmail_api | gmail_smtp
  providerMessageId String?
  status            OutboundEmailStatus
  attemptCount      Int                 @default(1)
  lastErrorCode     String?
  createdAt         DateTime            @default(now())
  updatedAt         DateTime            @updatedAt
  sentAt            DateTime?

  @@index([status, createdAt])
}
```

Transaction rules:

- Insert `PENDING` with the unique `dedupeKey` **before** the network call.
- On unique conflict: `SENT_ACCEPTED` or recent `PENDING` → return success (duplicate suppressed); `FAILED_AMBIGUOUS` → do not resend, surface a controlled error; `FAILED_DEFINITIVE` → allow a retry only if the caller explicitly requests it; `FAILED_REAUTH_REQUIRED` → do not retry until the Gmail OAuth grant is repaired.
- On success: set `SENT_ACCEPTED`, `providerMessageId`, `sentAt`. For the Gmail API, `providerMessageId` is the Gmail message `id` and is an acceptance reference, not proof of delivery.
- On definitive failure with fallback: update provider and attempt the secondary, then finalize.
- On ambiguous failure: set `FAILED_AMBIGUOUS`; never auto-retry or fallback.
- On Gmail `invalid_grant`: set `FAILED_REAUTH_REQUIRED`, alert operators, and do not auto-retry or fallback until re-authorization is complete.
- Retention: purge terminal rows older than 30 days via the existing maintenance worker (no new job type if it can be folded into `MAINTENANCE`).

If the team prefers no migration in this bugfix, Phase 1 can ship the in-memory guard and add the ledger later without changing the public interface.

### 6.7 Configuration

Proposed additions to `packages/server/src/config/env.ts` and `.env.example`:

```dotenv
# --- Email routing -----------------------------------------------------------
EMAIL_PROVIDER_PRIMARY=resend          # resend | brevo | gmail_api | gmail_smtp
EMAIL_PROVIDER_FALLBACK=brevo          # optional; empty disables fallback
EMAIL_FAILOVER_MODE=definitive         # definitive | off
EMAIL_SEND_TIMEOUT_MS=10000            # per provider attempt
EMAIL_FROM="Rota <no-reply@auth.example.org>"

# Optional per-task overrides; default = EMAIL_PROVIDER_PRIMARY
# EMAIL_ROUTE_VERIFICATION=resend
# EMAIL_ROUTE_PASSWORD_RESET=resend
# EMAIL_ROUTE_INVITE=brevo
# EMAIL_ROUTE_GOOGLE_NOTICE=resend

# --- Resend ------------------------------------------------------------------
RESEND_API_KEY="re_..."
# EMAIL_FROM_RESEND="Rota <no-reply@auth.example.org>"

# --- Brevo -------------------------------------------------------------------
BREVO_API_KEY="xkeysib-..."
BREVO_API_BASE_URL="https://api.brevo.com/v3"
# EMAIL_FROM_BREVO="Rota <no-reply@auth.example.org>"

# --- Gmail API (HTTPS; no-domain bridge or optional transport) ---------------
# GMAIL_API_CLIENT_ID="..."
# GMAIL_API_CLIENT_SECRET="..."
# GMAIL_API_REFRESH_TOKEN="..."          # encrypted at rest; never commit
# GMAIL_API_SENDER="rota@gmail.com"       # must match the authorizing account/alias
# GMAIL_API_USER_ID="me"
# GMAIL_API_TOKEN_URI="https://oauth2.googleapis.com/token"
# GMAIL_API_SCOPE="https://www.googleapis.com/auth/gmail.send"

# --- Gmail SMTP (local/dev or non-Render host only) --------------------------
# GMAIL_USER="rota@gmail.com"
# GMAIL_APP_PASSWORD="..."
# GMAIL_FROM="Rota <rota@gmail.com>"
# GMAIL_SMTP_HOST="smtp.gmail.com"
# GMAIL_SMTP_PORT=465
# GMAIL_SMTP_SECURE=true
```

Validation rules to add:

- `NODE_ENV=production`, Resend is the primary or only provider, and `EMAIL_FROM` is still `onboarding@resend.dev` → **fatal startup error** with a message pointing to the verified-domain requirement. When `gmail_api` is primary, require `EMAIL_FROM` (or the Gmail sender field) to be the authorized Gmail address and do not apply the Resend sandbox guard.
- `EMAIL_PROVIDER_PRIMARY=resend` → `RESEND_API_KEY` required (unless `MOCK_EMAIL=true`).
- `EMAIL_PROVIDER_PRIMARY=brevo` → `BREVO_API_KEY` required.
- `EMAIL_PROVIDER_PRIMARY=gmail_api` → `GMAIL_API_CLIENT_ID`, `GMAIL_API_CLIENT_SECRET`, `GMAIL_API_REFRESH_TOKEN`, and `GMAIL_API_SENDER` required. Reject if the sender is not the authorizing Gmail account unless a verified alias is documented. Once the token is already known to be in `FAILED_REAUTH_REQUIRED`, fail fast at startup with a re-authorization message rather than sending.
- `EMAIL_PROVIDER_PRIMARY=gmail_smtp` → `GMAIL_USER` and `GMAIL_APP_PASSWORD` required; in production, require an explicit `EMAIL_ALLOW_SMTP_IN_PRODUCTION=true` acknowledgement and warn about Render's port block.
- A configured fallback must differ from the primary and must have its credentials present.
- `EMAIL_SEND_TIMEOUT_MS` bounded to `1000..30000`.
- Reject CR/LF in `EMAIL_FROM` and provider sender fields (header-injection guard).
- Parse `Name <address>` once in a shared helper; validate the address; never pass raw user input as a header.
- Keep the Gmail API client and consent configuration separate from Rota's Google sign-in; reject any Gmail API configuration that reuses the sign-in client or requests a scope other than `gmail.send`.

Backward compatibility:

- `RESEND_API_KEY`, `EMAIL_FROM`, and `MOCK_EMAIL` retain their meanings.
- If `EMAIL_PROVIDER_PRIMARY` is unset, default to `resend` when `RESEND_API_KEY` is present; otherwise behave as today.
- When only Resend is configured and no fallback/routing is set, `createDefaultEmailDispatcher()` may keep returning `ResendEmailDispatcher` so the existing factory test remains valid. Dual-provider mode returns `RoutedEmailDispatcher`.

### 6.8 Error codes and caller behavior

| Code | HTTP | Meaning | Caller behavior |
|---|---|---|---|
| `EMAIL_NOT_CONFIGURED` | 503 | No usable provider for the task | Team invite: preserve the current pre-check and reject before creating the invite; auth: log and continue. |
| `EMAIL_DELIVERY_FAILED` | 502 | Definitive failure after all allowed providers | Team invite: invite remains committed; return link/resend guidance. Auth: log and continue. |
| `EMAIL_DELIVERY_AMBIGUOUS` | 502 | Outcome unknown; do not resend automatically | Team invite: return link/resend guidance with a distinct message; auth: log and continue. |
| `EMAIL_RATE_LIMITED` | 429 | Provider quota/rate limit | Surface a retry-later message; do not hammer. |
| `EMAIL_AUTH_FAILED` | 502 | Provider credentials rejected | Alert operators; do not retry. |
| `EMAIL_REAUTH_REQUIRED` | 503 | Gmail API refresh token is invalid/revoked; interactive re-consent is required | Alert operators; do not auto-retry; run the Gmail re-authorization runbook; fallback is allowed only if another provider is configured and the failed attempt was definitive. |
| `EMAIL_IDEMPOTENCY_CONFLICT` | 502 | Same idempotency key reused with a different payload | Alert operators; do not resend automatically. |
| `UNVERIFIED_DOMAIN_RESTRICTION` | 403 | Sender domain not verified | Alert operators; this is a configuration defect, not a user error. |

Preserve the existing `sanitizeEmailErrorCode()` behavior: logs contain only predefined codes, never raw provider messages or secrets.

### 6.9 Security and observability

- **No secrets in the client.** Brevo/Resend/Gmail API credentials and Gmail refresh tokens remain server-only; no mobile changes.
- **Gmail OAuth isolation.** Use a separate Google Cloud project/OAuth client and consent screen from Rota's Google sign-in; request only `gmail.send`; store the refresh token encrypted; log only a token fingerprint and status.
- **No OTP/token logging.** The current auth logs record `userId` and `errorCode`, not the OTP. Keep it that way.
- **No raw recipient addresses in the ledger.** Store a hash and domain only.
- **Sanitize templates.** HTML-escape user-controlled values (`displayName`, `teamName`, `inviterName`) before interpolation. This is a small hardening change; it does not alter visible copy.
- **Header-injection guard.** Reject CR/LF in sender/subject fields.
- **Structured logs:** `[EMAIL_SENT]`, `[EMAIL_FAILED]`, `[EMAIL_FALLBACK]` with task, provider, sanitized code, attempt, latency. No bodies, no keys, no OTPs.
- **Sentry:** capture only sanitized codes and task/provider names. Do not attach request bodies containing OTPs.
- **Timeout:** enforce an `AbortController`/transport timeout so a hung provider does not hold an HTTP request indefinitely. This is especially important for the password-reset transaction path (see Section 10).

### 6.10 Compatibility with current tests and callers

- `EmailDispatcher` method names/signatures remain valid. An optional second `context` argument can be added without breaking existing one-argument calls; the router warns when no stable key is supplied.
- `ResendEmailDispatcher` remains exported and keeps its 2-attempt behavior, now with an idempotency key.
- `MockEmailDispatcher` gains provider/failure injection helpers for tests but keeps its array properties.
- `UnconfiguredEmailDispatcher` keeps its 503 behavior and messages, updated to be provider-agnostic.
- Existing `email.service.test.ts` assertions about subjects, HTML content, retry counts, and error codes should continue to pass. New tests cover the router, Brevo, Gmail API/SMTP, env validation, MIME building, token refresh, and the ledger.
- Gmail API is optional. Resend-only behavior is unchanged when `EMAIL_PROVIDER_PRIMARY` is unset and no Gmail configuration is present.

---

## 7. Affected Files

| File | Change type | Purpose |
|---|---|---|
| `packages/server/src/modules/auth/email.service.ts` | Refactor + re-export | Keep the public import surface; delegate to templates/transports/router. |
| `packages/server/src/modules/email/email.types.ts` | New | Shared task, context, transport, and result types. |
| `packages/server/src/modules/email/email.templates.ts` | New (extracted) | Pure HTML/text renderers; identical copy; HTML escaping. |
| `packages/server/src/modules/email/email.errors.ts` | New | Failure classification and provider error mapping. |
| `packages/server/src/modules/email/transports/resend.transport.ts` | New | Resend HTTPS transport with `Idempotency-Key` and timeout. |
| `packages/server/src/modules/email/transports/brevo.transport.ts` | New | Brevo HTTPS transport using `fetch`; no new dependency. |
| `packages/server/src/modules/email/email.mime.ts` | New (optional) | RFC 2822 `multipart/alternative` MIME builder + base64url for Gmail API. |
| `packages/server/src/modules/email/transports/gmail-api.transport.ts` | New (optional) | Gmail API HTTPS transport; `messages.send` with `raw`; message-id capture. |
| `packages/server/src/modules/email/transports/gmail-api.token.ts` | New (optional) | Access-token cache, refresh, `invalid_grant` → `EMAIL_REAUTH_REQUIRED`. |
| `packages/server/src/modules/email/transports/gmail-smtp.transport.ts` | New (optional) | Gmail SMTP via `nodemailer`; feature-flagged. |
| `packages/server/src/modules/email/email.router.ts` | New | Per-task routing, bounded retry, definitive-only fallback, logging. |
| `packages/server/src/modules/email/email.ledger.ts` | New (optional) | Durable or in-memory dedupe. |
| `packages/server/src/modules/email/email.factory.ts` | New | Compose transports from env; preserve Resend-only factory behavior. |
| `packages/server/src/config/env.ts` | Modify | New env schema + production guards. |
| `.env.example` | Modify | Document routing, Brevo, Gmail API/SMTP, verified-domain requirement. |
| `packages/server/src/modules/auth/auth.service.ts` | Modify | Pass `dedupeKey` context; move dispatch outside the password-reset transaction; update provider-agnostic messages. |
| `packages/server/src/modules/teams/teams.service.ts` | Modify | Pass invite `dedupeKey`; provider-agnostic `EMAIL_NOT_CONFIGURED` copy. |
| `packages/server/prisma/directory/schema.prisma` | Modify (optional) | `OutboundEmail` ledger model/enums. |
| `packages/server/prisma/directory/migrations/<timestamp>_outbound_email_ledger/migration.sql` | New (optional) | Additive table/index migration. |
| `packages/server/src/__tests__/email.service.test.ts` | Extend | Preserve existing assertions; add idempotency/format checks. |
| `packages/server/src/__tests__/email-routing.test.ts` | New | Routing matrix, fallback, no-duplicate rules. |
| `packages/server/src/__tests__/email-transports.test.ts` | New | Resend/Brevo/Gmail API/Gmail SMTP mapping. |
| `packages/server/src/__tests__/email-gmail-api.test.ts` | New (optional) | MIME/base64url, token refresh, `invalid_grant`, 403/429/5xx, message-id capture. |
| `packages/server/src/__tests__/email-ledger.test.ts` | New (optional) | Concurrent dedupe, stale states, ambiguous handling. |
| `packages/server/src/__tests__/env.test.ts` | Extend | New env validation matrix. |
| `packages/server/src/__tests__/auth-otp-lifecycle.test.ts` | Extend | Context propagation and transaction ordering. |
| `packages/server/src/__tests__/team-management.test.ts` | Extend | Invite dedupe key, fallback success, ambiguous failure. |
| `packages/server/package.json` | Modify (optional) | Add `nodemailer` + `@types/nodemailer` **only if Gmail SMTP or a `MailComposer`-based MIME builder is approved**. A small internal MIME builder avoids the dependency. |
| `docs/integration-reports/BUG-039-Email-Delivery-Plan.md` | This document | Plan and evidence index. |
| `docs/FREE_TIER_DEPLOYMENT_PLAN.md` | Update after implementation | Replace the link-invite workaround with the verified-domain solution. |
| `docs/verification.md` | Update after implementation | Row 14 finding moves from limitation to resolution evidence. |

---

## 8. Implementation Plan (Phased, Approval-Gated)

### Phase 0 — Domain and provider verification (no code)

**Goal:** prove a sender identity can deliver before touching the codebase.

1. Determine whether the Owner already owns a domain. If yes, use a dedicated sending subdomain (e.g. `auth.<domain>`).
2. If not, request approval to register one free candidate (DigitalPlat preferred; EU.org secondary).
3. Create the minimum free provider accounts needed (Resend existing; Brevo if fallback approved). No paid plans, no cards.
4. Publish the exact verification records and complete Section 4.5.
5. Record evidence: DNS lookups, provider “Verified/Authenticated” status, test-message headers, timestamps.
6. **If the Owner chooses the Gmail API no-domain bridge instead:** create a dedicated Google Cloud project and Web-application OAuth client, enable the Gmail API, configure the consent screen (Personal mode or External, as approved), request only `gmail.send`, authorize the dedicated Gmail account once with `access_type=offline`, and store the refresh token encrypted. Verify that a message to an external Gmail/Outlook/Yahoo recipient arrives, record the Gmail message ID and headers, and record the consent-screen state and token expiry metadata.

**Exit criteria (domain path):** at least one provider shows the domain as verified/authenticated, and a message to an external Gmail/Outlook/Yahoo inbox passes SPF, DKIM, and DMARC. If this cannot be achieved for $0, stop and escalate the domain decision.

**Exit criteria (Gmail API bridge):** the Gmail API sends to an external Gmail/Outlook/Yahoo recipient, the message ID is recorded, the refresh token is stored durably, initial authorization and token refresh succeed, and the consent-screen state is documented as **not External → Testing** (so the seven-day Testing expiry does not apply). If the app is in External → Testing or the token cannot be refreshed, stop and escalate. Longer-term token reliability is tracked separately and is not a gate.

**Not started:** account creation, domain registration, DNS changes, OAuth consent configuration, and test emails all require explicit approval.

### Phase 1 — Configuration and factory foundation

- Add env vars and validation guards.
- Refactor the factory to select providers without changing Resend-only behavior.
- Add `.env.example` documentation.
- Tests: env matrix, factory selection, production guard against `onboarding@resend.dev`.

**Exit criteria:** existing tests pass; no network behavior changes; production startup rejects the known-bad sandbox sender.

### Phase 2 — Template extraction

- Move the four templates into pure renderers.
- Keep subject lines, HTML, and text byte-for-byte where possible.
- Add HTML escaping for user-controlled values.
- Snapshot/characterization tests for each template.

**Exit criteria:** rendered output matches current tests (except intentionally escaped values); no caller changes.

### Phase 3 — Transport abstraction + Resend transport

- Define `EmailTransport`, `RenderedEmail`, and `EmailTransportError`.
- Wrap Resend with timeout, `Idempotency-Key`, and structured error mapping.
- Keep `ResendEmailDispatcher` as a compatibility adapter.
- Tests: success, 403, 429, timeout, 5xx, idempotency-key propagation.

**Exit criteria:** Resend-only behavior is equivalent or safer; existing `email.service.test.ts` passes.

### Phase 4 — Brevo transport

- Implement `fetch`-based Brevo transport (no new dependency).
- Parse `Name <email>` into Brevo's `sender` object; validate header safety.
- Map Brevo status/error codes to the shared classifier.
- Tests with mocked `fetch`: 201, 400, 401, 403, 429, 5xx, network failure.

**Exit criteria:** Brevo can be selected alone or as fallback; no dependency changes.

### Phase 4b — Gmail API transport (optional, requires approval)

- Implement `email.mime.ts` (or a `nodemailer` `MailComposer` adapter if that dependency is approved): `multipart/alternative`, base64url `raw`, RFC 2047 header encoding, CR/LF guards.
- Implement the OAuth token manager: Web-application client, `access_type=offline`, access-token cache, refresh, and `invalid_grant` → `EMAIL_REAUTH_REQUIRED`.
- Implement `gmail-api.transport.ts` against `POST /gmail/v1/users/{userId}/messages/send` with `userId=me`.
- Use a separate Google Cloud project/OAuth client/consent screen from Rota's Google sign-in; request only `gmail.send`.
- Store the refresh token encrypted; never log it. Expose only a token fingerprint/status.
- Tests with mocked `fetch`: MIME/encoding, token refresh, `invalid_grant`, 400/401/403/429/5xx, timeout, message-id capture, and no auto-fallback on ambiguous outcomes.

**Exit criteria:** Gmail API-only mode works in tests; the no-domain bridge can send a real message in Phase 0; the re-authorization runbook is documented; no new dependency is required unless explicitly approved.

### Phase 5 — Gmail SMTP transport (optional, requires approval)

- Add `nodemailer` and `@types/nodemailer`.
- Implement 465/587 transport with TLS, timeouts, and error mapping.
- Feature-flag production use; default off.
- Tests with a mocked transport; no live SMTP in CI.

**Exit criteria:** Gmail SMTP-only mode works in local tests; production startup warns/blocks unless explicitly acknowledged. Document that Render Free cannot use it.

### Phase 6 — Router, fallback, and duplicate safety

- Implement per-task routing, bounded retry, and definitive-only fallback.
- Implement the state machine in Section 6.4.
- Add structured logs and sanitized error codes.
- Tests: every routing mode, fallback on definitive, **no fallback on ambiguous**, no duplicate provider calls, 409 handled without a resend.

**Exit criteria:** the no-duplicate test suite passes; a primary failure that is ambiguous results in exactly one provider call.

### Phase 7 — Optional durable ledger

- Add the directory model/migration only after approval and a backup.
- Implement insert-before-send, conflict handling, terminal states, and retention.
- Tests: concurrent sends, duplicate suppression, stale `PENDING`, `FAILED_AMBIGUOUS` no-retry.
- If not approved: ship the in-memory single-flight guard and document the reduced guarantee.

**Exit criteria:** repeated/concurrent sends for the same `dedupeKey` produce one provider call; ambiguous rows never auto-resend.

### Phase 8 — Call-site wiring

- Pass `dedupeKey`/context from `auth.service.ts` and `teams.service.ts`.
- Move password-reset and Google-notice dispatch **outside** the `$transaction` block so a slow provider does not hold a database transaction. This fixes the connection/lock risk; it does **not** by itself eliminate the anti-enumeration timing difference. If timing parity is required, enqueue the email (PRD-aligned `EMAILS` queue) or apply a constant-time response strategy as a separate, explicitly approved change.
- Update provider-agnostic error messages in `teams.service.ts`.
- Preserve auth's best-effort logging and team invite's “invite committed, email failed” semantics.

**Exit criteria:** all dispatch sites pass a stable key; auth tests and team-management tests pass; no OTP/token leakage.

### Phase 9 — Regression, documentation, and INT-7 unblock

- Run the full server test suite; report exact passed/failed/skipped counts (zero skips).
- Update `.env.example`, `docs/FREE_TIER_DEPLOYMENT_PLAN.md`, `docs/verification.md`.
- Produce a verification report with DNS/provider/deliverability evidence.
- Only then recommend resuming INT-7.

**Exit criteria:** Section 22 traceability updated; INT-7 approval requested separately.

---

## 9. Test Plan

### 9.1 Unit tests

| ID | Test | Expected |
|---|---|---|
| T-BUG039-01 | Resend-only routing | All four tasks call Resend; no fallback. |
| T-BUG039-02 | Brevo-only routing | All four tasks call Brevo. |
| T-BUG039-03 | Gmail API-only routing (mocked) | All four tasks call the Gmail API transport; no SMTP call. |
| T-BUG039-03a | Gmail SMTP-only routing (mocked) | All four tasks call the SMTP transport. |
| T-BUG039-03b | Gmail API token refresh | Cached access token is refreshed before expiry; concurrent sends share one refresh. |
| T-BUG039-03c | Gmail API `invalid_grant` | Surfaces `EMAIL_REAUTH_REQUIRED`; no retry and no automatic fallback. |
| T-BUG039-03d | Gmail API MIME construction | `multipart/alternative` HTML + text, base64url `raw`, `To`/`Cc`/`Bcc`, RFC 2047 display names, CR/LF injection rejected. |
| T-BUG039-03e | Gmail API `200` then later `429` | First send is `SENT_ACCEPTED`; a later limit error triggers reconciliation, not a resend. |
| T-BUG039-04 | Per-task routing | Invite uses Brevo; verification uses Resend; no cross-calls. |
| T-BUG039-05 | Definitive primary failure + fallback | Secondary is called once; result succeeds. |
| T-BUG039-06 | Ambiguous primary failure | Secondary is **not** called; `EMAIL_DELIVERY_AMBIGUOUS`. |
| T-BUG039-07 | Both providers definitive failure | Exactly two provider calls; `EMAIL_DELIVERY_FAILED`. |
| T-BUG039-08 | Resend idempotency key | Same key on retry; key changes for a new challenge. |
| T-BUG039-09 | Resend 409 | `concurrent_idempotent_requests` is treated as in-flight/suppressed; `invalid_idempotent_request` does not resend and surfaces a conflict. |
| T-BUG039-10 | Template parity | Subjects/HTML/text match current output for all four templates. |
| T-BUG039-11 | HTML escaping | `<script>` in a team name is escaped, not injected. |
| T-BUG039-12 | Env production guard | `onboarding@resend.dev` fails startup in production. |
| T-BUG039-13 | Missing credentials | Clear startup/validation error per provider. |
| T-BUG039-14 | Header injection | CR/LF in sender fields is rejected. |
| T-BUG039-15 | Timeout | Transport aborts within the configured timeout. |
| T-BUG039-16 | Ledger duplicate | Same `dedupeKey` yields one provider call. |
| T-BUG039-17 | Ledger ambiguous | `FAILED_AMBIGUOUS` never auto-retries. |
| T-BUG039-18 | Ledger stale `PENDING` | Stale row is recoverable without duplicating a sent email. |

### 9.2 Integration tests (no live email)

- Registration → verification dispatch receives a `verify:<userId>:<challengeId>` key.
- Verification resend → new challenge, new key, second email allowed.
- Password reset → dispatch occurs after the transaction commits; generic 202 preserved.
- Google-only reset → notice dispatched; no password credential created.
- Team invite EMAIL → invite committed; success path sends one email; definitive failure returns `EMAIL_DELIVERY_FAILED`; fallback success returns success; ambiguous failure returns the link/resend guidance.
- Team invite resend → new `expiresAt`/token, new key, one send.
- `isConfigured` pre-check → provider-agnostic 503 message.
- Gmail API no-domain bridge → all four tasks dispatch once with no domain/DNS configuration; the mocked transport records a Gmail message `id`; the sender is the configured Gmail address.

### 9.3 Manual sandbox tests (requires approval)

- Send one verification-style message to a controlled Gmail address; confirm inbox placement and `spf=pass`, `dkim=pass`, `dmarc=pass`.
- Send to a controlled Outlook/Hotmail address and a Yahoo address; record placement (inbox/spam/rejected).
- Revoke the primary API key temporarily; confirm fallback behavior and logs (no secrets).
- Exhaust/mock a 429; confirm no retry storm and a clear error.
- Confirm the provider dashboard shows exactly one message per logical send.
- **Gmail API only:** send to a controlled Gmail/Outlook/Yahoo recipient from the dedicated Gmail account; record the returned Gmail message `id`, the received `Authentication-Results`, and inbox/spam placement. Confirm the From address is the authorized Gmail account.
- **Gmail API only:** revoke the app's access in the Google Account security settings (or use an invalid refresh token in a scratch environment); confirm `EMAIL_REAUTH_REQUIRED`, an operator alert, no retry, and no duplicate fallback send.
- **Gmail API only:** record the consent-screen state and confirm it is **not External → Testing**; record a successful initial authorization and at least one token refresh. Longer-term token reliability is tracked separately, not as a seven-day gate.

### 9.4 Regression

- Full server suite: `npm run test` (or the project's canonical command) with exact counts.
- Typecheck/build: `npm run typecheck`, `npm run build` in `packages/server`.
- Env tests: `env.test.ts` plus the new matrix.
- No skipped tests; no live provider calls in CI.

### 9.5 Evidence and traceability

- DNS record exports and timestamps.
- Provider domain-verification screenshots/status (no API keys).
- Delivered message IDs and `Authentication-Results` headers (redact recipient addresses if needed).
- Test run summary with counts.
- Mapping to PRD FR-005a, FR-012/013, FR-022, AC-AUTH, AC-TEAM, and Section 22 rows.

---

## 10. Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Resend rejects a free subdomain as shared/public | Medium–High | Blocks the free path | Run the Section 4.5 gate first; keep Brevo as an alternative; fall back to an owned/paid domain with approval. |
| Brevo rejects the free subdomain or requires a paid domain | Medium | Removes the fallback | Verify both providers before committing; do not rely on a single provider. |
| Free domain is suspended or disappears | Medium | Email outage | Prefer a provider with a written AUP and abuse handling; monitor DNS; keep a migration path to an owned domain. |
| Shared-suffix reputation causes spam placement | High | OTPs/invites missed | Test Gmail/Outlook/Yahoo; use a dedicated subdomain; warm up; consider a paid domain if placement fails. |
| Duplicate OTP/invite from fallback | Low if designed correctly; High if naive | Confusing/security-relevant | Definitive-only fallback; Resend idempotency keys; ledger; no auto-retry on ambiguous outcomes. |
| Provider quota exhaustion (100/day Resend) | Medium for bursts | Failed sends | Brevo fallback (300/day); surface 429; monitor; consider queueing. |
| Gmail SMTP blocked on Render | Certain | Gmail SMTP-only production fails | Do not use Gmail SMTP in production on Render Free; feature-flag and document. |
| Gmail API refresh token expires or is revoked | Medium over time | All Gmail sends fail until a human re-authorizes | Dedicated Gmail account; encrypted token storage with backup; `invalid_grant` alert and documented re-authorization runbook; prefer Personal mode or a verified app over External+Testing. |
| Gmail API app stuck in External+Testing | Medium | 7-day refresh-token expiry makes unattended delivery impossible | Not permitted by the approved scope: confirm the consent-screen state in Phase 0 and use Personal mode or External → In production. External → Testing is not a configuration gate exception. |
| Gmail API account suspension or daily limit | Medium at volume | OTPs/invites stop; possible account loss | Dedicated account; stay well under ~500/day; transactional content only; monitor 403/429; keep Brevo/Resend fallback and a migration path. |
| Gmail API `200` treated as delivered | Medium if misinterpreted | Duplicate or missed email | Store the message `id` as acceptance only; reconcile before resend; never auto-retry/fallback on `ACCEPTED_NOT_DELIVERED`. |
| Gmail API has no provider idempotency key | Certain | Duplicate send on ambiguous retry | Definitive-only fallback; ledger/single-flight; no retry on timeout/reset; Gmail message-id reconciliation. |
| OAuth verification delay for `gmail.send` | Medium–High for External apps | Blocks broad/public use | Use Personal mode if eligible; otherwise start verification early with privacy policy, scope justification, and demo; keep the domain + Resend path as the production plan. |
| New `nodemailer` dependency | Certain if Gmail SMTP or `MailComposer` is approved | Supply-chain/review overhead | Optional phase; explicit approval; server-only; pin version. The Gmail API path can use an internal MIME builder instead. |
| Live directory migration | Low | Operational risk | Additive table; backup first; apply to scratch before live; approval gate. |
| Email dispatch inside password-reset transaction | Existing | Connection hold/timing side-channel | Move dispatch after commit in Phase 8; add tests. |
| OTP leakage in logs | Low | Security | Preserve sanitized codes; never log payloads; redact. |
| Provider error shapes change | Medium | Misclassification | Conservative default to ambiguous; tests per provider; alert on unknown codes. |

---

## 11. Decisions Required From the Owner

1. **Do you already own a domain** that can be used for `auth.<domain>`? If yes, this is the recommended path and avoids both the free-domain and Gmail-account risks.
2. If not, **approve free-domain registration** with DigitalPlat (`*.dpdns.org`, external nameservers) as the first candidate? This requires creating an account and registering a subdomain.
3. If DigitalPlat fails the gate, **approve EU.org** (may take an unpredictable time) or a **low-cost domain** (outside $0, explicit approval required)?
4. **If avoiding a domain entirely, is a `@gmail.com` sender acceptable for INT-7?** If yes, approve the **Gmail API no-domain bridge**: a dedicated Google Cloud project/OAuth client, a dedicated Gmail account, consent-screen configuration (Personal mode or External, as approved), one-time authorization, and encrypted refresh-token storage. This is a product/brand decision, not only a technical one.
5. **If Gmail is chosen, is the API sufficient, or is Gmail SMTP also required?** Gmail SMTP is local/dev or non-Render only; Gmail API works on Render Free.
6. **Approve adding `nodemailer`** only if Gmail SMTP or a `MailComposer`-based MIME builder is wanted. A small internal MIME builder avoids the dependency.
7. **Approve Brevo account creation** for the fallback provider (free, no card)?
8. **Approve the optional `OutboundEmail` directory migration**, or prefer the in-memory dedupe guard for this bugfix?
9. **Approve test emails** to Owner-controlled Gmail/Outlook/Yahoo addresses for deliverability evidence?
10. **Approve resuming INT-7** only after the implementation and verification report are accepted.

---

## 12. Approval Checklist

- [ ] Domain strategy chosen (existing domain / DigitalPlat / EU.org / paid domain / Gmail API no-domain bridge).
- [ ] If the domain path is chosen: free-domain Section 4.5 gate scheduled and owned.
- [ ] If the Gmail API path is chosen: sender identity (`@gmail.com`) accepted; dedicated Google Cloud project, OAuth Web client, and consent-screen mode approved; refresh-token storage and re-authorization runbook approved; authorization kept separate from Rota Google sign-in; only `gmail.send` requested.
- [ ] Provider pair chosen (Resend + Brevo recommended).
- [ ] Gmail transport scope decided (Gmail API on Render / Gmail SMTP local only / not needed).
- [ ] `nodemailer` dependency decision recorded.
- [ ] Ledger vs. in-memory dedupe decision recorded.
- [ ] Permission to create provider accounts and register a domain, or to create the Gmail OAuth client and authorize the Gmail account.
- [ ] Permission to send controlled test emails.
- [ ] Permission to modify code/config and, if selected, add the directory migration.
- [ ] INT-7 remains paused until the verification report is accepted.

---

## 13. Sources

### Internal

- `packages/server/src/modules/auth/email.service.ts`
- `packages/server/src/modules/auth/auth.service.ts`
- `packages/server/src/modules/teams/teams.service.ts`
- `packages/server/src/config/env.ts`
- `packages/server/src/infra/bullmq/bullmq.types.ts`
- `packages/server/src/infra/bullmq/queue.registry.ts`
- `packages/server/src/__tests__/email.service.test.ts`
- `.env.example`
- `docs/FREE_TIER_DEPLOYMENT_PLAN.md`
- `docs/verification.md`
- `docs/Rota_PRD_Revised_Build_Ready (1).md` (FR-005a, FR-012/013, FR-022, Section 6.1, line 884, line 1072, line 1105)

### External — Resend

- Verified domains: <https://resend.com/docs/dashboard/domains/introduction>
- 403 sandbox restriction: <https://resend.com/docs/knowledge-base/403-error-resend-dev-domain>
- Account quotas and limits: <https://resend.com/docs/knowledge-base/account-quotas-and-limits>
- Idempotency keys: <https://resend.com/docs/dashboard/emails/idempotency-keys>
- Test emails: <https://resend.com/docs/dashboard/emails/send-test-emails>
- Pricing: <https://resend.com/pricing>

### External — Brevo

- Free plan limits: <https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan>
- Create a sender: <https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email>
- Authenticate a domain: <https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC>
- Domain authentication FAQ: <https://help.brevo.com/hc/en-us/articles/17286219877778-FAQs-About-domain-authentication-Brevo-code-DKIM-DMARC>
- Domain setup for deliverability: <https://help.brevo.com/hc/en-us/articles/35852083084178-Domain-setup-for-better-email-deliverability>
- Transactional email API: <https://developers.brevo.com/reference/sendtransacemail>
- API guide: <https://developers.brevo.com/docs/send-a-transactional-email>

### External — Gmail API

- Gmail API overview: <https://developers.google.com/gmail/api>
- `users.messages.send`: <https://developers.google.com/gmail/api/reference/rest/v1/users.messages/send>
- Sending guide (MIME + base64url `raw`): <https://developers.google.com/workspace/gmail/api/guides/sending>
- Quotas and sending limits: <https://developers.google.com/gmail/api/reference/quota>
- Error handling: <https://developers.google.com/gmail/api/guides/handle-errors>
- Gmail API scopes (`gmail.send`): <https://developers.google.com/gmail/api/auth/scopes>
- OAuth 2.0 overview and refresh-token expiry: <https://developers.google.com/identity/protocols/oauth2>
- OAuth 2.0 web-server flow: <https://developers.google.com/identity/protocols/oauth2/web-server>
- Configure OAuth consent and scope categories: <https://developers.google.com/workspace/guides/configure-oauth-consent>
- When verification is not needed (Personal mode / Limited Audience): <https://support.google.com/cloud/answer/13464323>
- Usage tiers and pricing: <https://developers.google.com/workspace/guides/quota-usage-tiers>
- Gmail sending limits (personal and Workspace): <https://support.google.com/mail/answer/22839>, <https://support.google.com/a/answer/166852>
- Gmail program policies: <https://support.google.com/mail/answer/16734397>

### External — Gmail SMTP

- Gmail SMTP settings: <https://support.google.com/a/answer/176600>
- App passwords: <https://support.google.com/accounts/answer/185833>
- Gmail sending limits: <https://support.google.com/mail/answer/22839>
- Nodemailer SMTP: <https://nodemailer.com/smtp/>

### External — Hosting restrictions

- Render Free limits (SMTP ports): <https://render.com/docs/free>
- Render: “Can I send email over SMTP from Render?”: <https://render.com/articles/can-i-send-email-over-smtp-from-render>
- Render changelog (September 2025 SMTP block): <https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports>

### External — Free domain providers

- EU.org: <https://nic.eu.org/>
- EU.org registration steps (human review “can take a few days”): <https://nic.eu.org/register.html>
- EU.org general policy: <https://nic.eu.org/policy.html>
- EU.org direct-subdomain rules: <https://nic.eu.org/top-policy.html>
- DigitalPlat Domains: <https://domain.digitalplat.org/>
- DigitalPlat Acceptable Use Policy: <https://domain.digitalplat.org/acceptable-use-policy>
- FreeDNS: <https://freedns.afraid.org/>
- is-a.dev: <https://www.is-a.dev/>
- is-a.dev docs: <https://docs.is-a.dev/>
- is-a.dev FAQ (root subdomain policy, record types, NS restrictions): <https://docs.is-a.dev/faq/>
- js.org: <https://js.org/>
- pp.ua: <https://pp.ua/>
- Freenom: <https://www.freenom.com/>

---

**End of plan. No implementation has begun. INT-7 remains paused pending explicit approval.**
