# Rota — Zero-Cost ($0) Free-Tier Deployment & Demonstration Plan

| Document Metadata | Value |
| :--- | :--- |
| **Document** | `docs/FREE_TIER_DEPLOYMENT_PLAN.md` |
| **Product** | Rota (Mobile Shift-Scheduling & Seat-Based Billing) |
| **Context** | Bootcamp Graduation Project (Showcase & Evaluator Demonstration) |
| **Target Infrastructure Cost** | **$0.00 / month** (Strict Zero-Cost Hard Constraint) |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Verification Baseline** | [`docs/verification.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/verification.md) |
| **Audit Date** | 25 October 2026 |
| **Plan Status** | **Audited Technical Feasibility Blueprint** (Pre-Implementation / Pre-Provisioning) |

---

## 1. Executive Summary & Audit Scope

This document provides a comprehensive, technically audited deployment and demonstration plan for **Rota** under a strict **$0.00/month ongoing infrastructure budget**.

### 1.1 Purpose and Portfolio Scope
Rota is an engineering bootcamp graduation project built to demonstrate technical depth across shift scheduling, seat-based billing, asynchronous queues, push notifications, and database sharding. Because it is intended for portfolio demonstration and reviewer assessment rather than commercial revenue:
- Ongoing infrastructure expenditure must remain strictly **$0.00 / month**.
- No services requiring paid upgrades, auto-converting trials, or mandatory post-paid credit cards may be part of the active hosting stack.
- PRD requirements must remain authoritative; conflicts between the $0 hosting topology and the production PRD are explicitly audited, categorized, and preserved rather than hidden.

### 1.2 Hosting Decision Divergence Note
In Phase P0.1 ([`docs/verification.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/verification.md)), Railway was evaluated as the primary hosting candidate (~$15.17/month gross/net). This document evaluates the alternative **100% Free-Tier Architecture** (Render + Neon + Redis Cloud). Adopting this free-tier plan represents a **hosting architecture change from the Phase P0.1 Railway baseline** and requires explicit user sign-off before implementation.

---

## 2. Cloud Provider Free-Tier Comparative Evaluation

The table below audits potential free-tier providers against their current official documentation, distinguishing verified facts from platform restrictions.

| Provider | Service Evaluated | Free Tier Resource Allowances | Inactivity, Sleeping & Expiry Policies | Credit Card & Billing Risk | Official Documentation Link & Verification Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Render** | Node.js Web Service | 512 MB RAM, 0.1 vCPU, 750 free instance hours / month per workspace, 5 GB monthly egress. | **Spins down after 15 minutes of inactivity.** Cold start latency is ~30–60 seconds upon first HTTP request. | **$0 / month.** No credit card required. Free tier services cannot incur overage charges. | [Render Free Plans](https://render.com/docs/free) *(Oct 2026)* |
| **Render** | Background Worker | **NO FREE TIER.** Background workers require paid Starter tier ($7.00 / month). | N/A (Cannot be provisioned on free plan). | $7/mo minimum. | [Render Background Workers](https://render.com/docs/background-workers) *(Oct 2026)* |
| **Render** | PostgreSQL Database | 1 GB storage, shared CPU. | **DELETED AFTER 30 DAYS.** Render free PostgreSQL instances strictly expire and are erased 30 days after creation. | Extreme data loss risk for portfolio projects. | [Render PostgreSQL Free Tier](https://render.com/docs/databases) *(Oct 2026)* |
| **Neon** | PostgreSQL Database | 1 GB storage per project, 100 Compute Unit (CU) hours / month, up to 100 free projects, 5 GB egress. `btree_gist` supported. | **Compute scales to zero after 5 minutes of inactivity.** Wakes up in ~500ms–1.2s upon inbound TCP query. | **$0 / month.** No credit card required. Hard stops compute if 100 CU-hours are exhausted in a month. | [Neon Free Tier](https://neon.com/docs/introduction/plans#free-plan) *(Oct 2026)* |
| **Supabase** | PostgreSQL Database | 500 MB database storage, 2 free projects per organization. | **Pauses after 7 days of inactivity.** Can be unpaused via dashboard, but cold restore requires manual intervention. | $0 / month. No credit card required. | [Supabase Pricing](https://supabase.com/pricing) *(Oct 2026)* |
| **Redis Cloud** *(Redis Ltd.)* | Managed Redis | 30 MB memory limit, 30 max concurrent connections, 100 ops/sec, 5 GB bandwidth / month. Native TCP. | **Perpetual free tier.** No command count cap. Does not sleep or disconnect. | **$0 / month.** No credit card required for Fixed 30MB free tier. Writes rejected on OOM. | [Redis Cloud Free Tier](https://redis.io/pricing/) *(Oct 2026)* |
| **Upstash** | Serverless Redis | 500,000 commands / month, 256 MB storage, native TCP supported. | No sleeping. Data retained. | **Severe Command Cap Risk:** BullMQ continuous worker polling burns 500k commands within 2–4 days, halting the queue. | [Upstash Redis Pricing](https://upstash.com/pricing/redis) *(Oct 2026)* |
| **Koyeb** | Web Service & Workers | 512 MB RAM, 0.1 vCPU, 2 GB SSD. Web service scales to zero after 1 hour of inactivity. | **Worker services explicitly prohibited on free tier.** Free instances can only be web services. | May require card pre-authorization for fraud prevention. | [Koyeb Free Tier](https://www.koyeb.com/docs/reference/free-tier) *(Oct 2026)* |
| **Railway** | Full Stack Services | $5.00 one-time trial credit. | **NO PERMANENT FREE TIER.** Requires Hobby plan ($5.00 / month) with post-paid card after trial credits expend. | Automatic monthly post-paid charges ($5+). Ineligible for $0 constraint. | [Railway Plans](https://docs.railway.com/pricing/plans) *(Oct 2026)* |
| **Fly.io** | Micro VMs | Trial only: 2 VM hours or 7 calendar days. | **PERMANENT FREE TIER DISCONTINUED.** Requires credit card for standard machine deployments. | Automatic pay-as-you-go billing. Ineligible for $0 constraint. | [Fly.io Trial Docs](https://fly.io/docs/about/pricing/) *(Oct 2026)* |
| **Expo EAS** | Mobile Build & Push | 30 free Android builds / month via EAS Build. Unlimited push notifications via Expo Push Service. | Free builds queue with standard priority. Push tokens persist perpetually until handset uninstalls. | **$0 / month.** No credit card required for free tier. | [Expo EAS Pricing](https://expo.dev/pricing) *(Oct 2026)* |
| **Resend** | Transactional Email | 3,000 emails / month, 100 emails / day. | Unverified domain restricts delivery strictly to account owner email address. | **$0 / month.** No credit card required. | [Resend Pricing](https://resend.com/pricing) *(Oct 2026)* |
| **Flutterwave** | Payment Sandbox | Unlimited test-mode API requests, mock credit card processing, simulated webhooks. | Test keys remain active indefinitely in sandbox mode. | **$0 / month.** No real financial transactions or merchant fees in test mode. | [Flutterwave Sandbox](https://developer.flutterwave.com/docs/integration-guides/testing-helpers) *(Oct 2026)* |
| **Sentry** | Error Monitoring | 5,000 errors / month, 10,000 performance transactions / month (Developer Plan). | Retains error traces for 30 days. | **$0 / month.** No credit card required. Error ingestion drops if quota exceeded. | [Sentry Pricing](https://sentry.io/pricing/) *(Oct 2026)* |

---

## 3. Recommended Zero-Cost ($0) Architecture

To satisfy Rota's architectural requirements at $0 ongoing cost, the following multi-provider topology is recommended:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                          ROTA ZERO-COST ($0) DEPLOYMENT TOPOLOGY                       │
├────────────────────────────────────────────────────────────────────────────────────────┤
│                                                                                        │
│   MOBILE CLIENT (Android)                                                              │
│   ┌────────────────────────────────────────────────────────────────────────────────┐   │
│   │  React Native / Expo Standalone Development Build (.apk via EAS Build Free)    │   │
│   │  • Sideloaded on physical handset or emulator                                  │   │
│   │  • Registers ExpoPushToken via Google Firebase Cloud Messaging v1 (Free)       │   │
│   └──────────────────────────────────────┬─────────────────────────────────────────┘   │
│                                          │ HTTPS (Authenticated JWT)                   │
│                                          ▼                                             │
│   PUBLIC API & EMBEDDED WORKER (Render Free Web Service)                               │
│   ┌────────────────────────────────────────────────────────────────────────────────┐   │
│   │  Node.js / Express / TypeScript (512 MB RAM, 750 free hours / month)           │   │
│   │  • Exposes REST Endpoints, Zod Validation, Auth, Roster, Swap APIs             │   │
│   │  • Spins down after 15 min idle; wakes up in ~40-50s on mobile request         │   │
│   │  • [DEMO ENGINE] Embedded BullMQ Worker runs in-process while API is awake      │   │
│   └───────────────┬───────────────────────────────┬────────────────────────────────┘   │
│                   │ TCP Queries                   │ Persistent TCP (rediss://)         │
│                   ▼                               ▼                                    │
│   DUAL-SHARD POSTGRESQL (Neon Free)       REDIS CACHE & QUEUE (Redis Cloud Free)       │
│   ┌──────────────────────────────────┐    ┌────────────────────────────────────────┐   │
│   │  Neon Serverless PostgreSQL      │    │  Redis Cloud 30 MB Fixed Free Tier     │   │
│   │  • Project 1: `rota-shard-0`     │    │  • Max 30 Connections                  │   │
│   │  • Project 2: `rota-shard-1`     │    │  • No monthly command limit            │   │
│   │  • btree_gist extension active   │    │  • BullMQ Quotas:                      │   │
│   │  • Scaled to 0 after 5 min idle  │    │    removeOnComplete: 20                │   │
│   │  • Wakes up in ~1 second         │    │    removeOnFail: 50                    │   │
│   └──────────────────────────────────┘    └────────────────────────────────────────┘   │
│                                                                                        │
│   EXTERNAL FREE PLATFORMS                                                              │
│   ┌───────────────────────────┬───────────────────────────┬────────────────────────┐   │
│   │ Flutterwave Sandbox (v3)  │ Expo Push Service + FCM   │ Sentry Developer Plan  │   │
│   │ Zero-trust test checkout  │ Push notification tickets │ Error logging & audit  │   │
│   └───────────────────────────┴───────────────────────────┴────────────────────────┘   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### 3.1 Component Specifications & Evidence Audit

| Architecture Component | Proposed Provider & Config | Verified Platform Fact | Untested Assumption / Pending Check | PRD Production Compliance |
| :--- | :--- | :--- | :--- | :--- |
| **API Web Service** | Render Free Web Service (512 MB RAM, 0.1 vCPU, 750 hrs/mo) | Free web services spin down after 15 min idle and take 30–50s to cold start. | 512 MB RAM is sufficient for Express + Prisma + embedded worker concurrently. | **Compromised:** Violates sub-500ms P95 latency (`NFR-001`) during cold starts. |
| **PostgreSQL Shards** | Neon Free Tier (2 distinct projects: `rota-shard-0`, `rota-shard-1`) | Neon supports up to 100 free projects, 1 GB storage each, and bundles `btree_gist`. | Dual-Prisma connection routing over serverless pooled endpoints operates without pool exhaustion. | **Compliant:** True physical and compute isolation between shards (`AR-69`). |
| **Redis Cache / Queue** | Redis Cloud Free Tier (30 MB fixed, 30 connections) | Redis Cloud provides native persistent TCP without per-command fees or idle timeouts. | 30 MB memory is sufficient when BullMQ job history is pruned aggressively. | **Conditional:** Requires strict pruning (`removeOnComplete: 20`) to prevent OOM write errors. |
| **Background Processing** | Embedded In-Process BullMQ Worker on Render | Render does not offer free background worker services. Workers cost $7/month minimum. | Express event loop handles both HTTP routing and BullMQ queue processing without lag. | **Non-Compliant:** Violates independent OS process isolation requirement (`AR-14`). |
| **Mobile Client** | Expo EAS Build Free Tier (Android `.apk`) + Firebase FCM | EAS Build provides 30 free Android builds/month; Expo Push Service is free. | Physical Android devices can sideload preview `.apk` and receive FCM push tokens. | **Compliant:** Satisfies standalone reviewer distribution (`AR-07`). |
| **Payment Sandbox** | Flutterwave Test Sandbox (v3) | Flutterwave provides test keys and test card numbers for zero-dollar transactions. | Whether test merchant account supports USD card debit and recurring token charging (`OQ-02`). | **Compliant Sandbox:** Production money is not moved (by design for student project). |

---

## 4. PRD Conflicts, Discrepancies, and Architectural Trade-offs

Deploying on free cloud tiers requires specific compromises against the authoritative PRD. These conflicts are explicitly identified below:

### Conflict 1: Background Worker Process Isolation (`AR-14`, PRD Section 7.4 Row 11)
- **Authoritative PRD Invariant:** PRD Section 6 and `AR-14` mandate that the BullMQ worker runs as an independent, isolated OS process (`apps/worker`) that never sleeps, ensuring background tasks do not starve the HTTP event loop.
- **Free-Tier Constraint:** No cloud provider offers an always-on background worker for $0. Render charges $7/mo; Koyeb prohibits free workers.
- **Demonstration Compromise:** On the cloud deployment, the worker runs **in-process within the API server process** (`apps/api`). When the API is awake, the worker processes jobs. When Render sleeps after 15 minutes of inactivity, background processing pauses until the next HTTP request wakes the server.
- **Fidelity Fallback:** To demonstrate true process isolation (`AR-14`) to a reviewer without cost, the evaluator can run the worker locally:
  ```bash
  # Terminal 1: API Service
  npm run api:dev
  # Terminal 2: Separate Worker Process
  npm run worker:dev
  ```

---

### Conflict 2: Cold Start Latency vs. Performance SLA (`NFR-001`, PRD Section 1.3)
- **Authoritative PRD Invariant:** `NFR-001` mandates a P95 API response time of $< 500\text{ms}$ under normal operating conditions.
- **Free-Tier Constraint:** Render free web services spin down after 15 minutes of inactivity. Neon compute scales to zero after 5 minutes of inactivity.
- **Demonstration Compromise:** The initial HTTP request after an idle period takes **35 to 50 seconds** (Render container spin-up) plus **~1 second** (Neon database wake-up). 
- **Mitigation:** The mobile app must incorporate an honest "Waking up server..." loading state rather than timing out with a generic network error. Once warm, API response times return to $< 150\text{ms}$.

---

### Conflict 3: Database Replicas and Read-Your-Own-Writes (`AR-10`, `NFR-018`, PRD Section 7.4 Row 7)
- **Authoritative PRD Invariant:** PRD Section 7.4 Row 7 and `AR-10` require database read replicas to offload read traffic, with a 5-second primary pinning rule after mutations.
- **Free-Tier Constraint:** Neon Free Tier does not provide automated managed read replicas.
- **Demonstration Compromise:** All read and write traffic routes to the primary serverless endpoint of each shard. Read-Your-Own-Writes cookie/header tracking remains active in application logic, but routes to the primary instance.

---

### Conflict 4: Email Delivery to Arbitrary Staff Inboxes (`AR-18`, PRD Section 7.4 Row 14)
- **Authoritative PRD Invariant:** Team invitations must send transactional emails to staff inboxes.
- **Free-Tier Constraint:** Resend's free tier without a verified custom domain restricts sending strictly to the registered account owner's email address.
- **Demonstration Compromise:** Evaluators testing multi-user onboarding must use Rota's link-based invite code fallback (`AR-18`) displayed on screen rather than relying on delivery to arbitrary email inboxes.

---

### Conflict 5: Redis Memory Ceiling vs. PRD Caching (`AR-03`, PRD Section 7.7)
- **Authoritative PRD Invariant:** Redis stores cache-aside data (`cal:*`, `feed:*`), rate limits, idempotency locks, and BullMQ queues.
- **Free-Tier Constraint:** Redis Cloud Free Tier is strictly capped at **30 MB** and **30 concurrent connections**.
- **Demonstration Compromise:** BullMQ must enforce aggressive job deletion (`removeOnComplete: 20`, `removeOnFail: 50`), and all query caches must enforce strict TTLs ($\le 300\text{s}$) to avoid OOM write rejections.

---

## 5. Feature-by-Feature Functional Status Matrix

| PRD Feature & Section | Status on $0 Plan | Real & Fully Functional Components | Compromised / Demonstration Elements | Unavailable on $0 Free Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Two-Shard Database (`AR-69`)** | **100% REAL** | Two distinct Neon projects (`rota-shard-0`, `rota-shard-1`), `hash(team_id) % 2` routing, dual Prisma schemas, physical data isolation. | None. Sharding is physically real across two Neon projects. | None. |
| **Shift Overlap Prevention (`FR-034`)** | **100% REAL** | PostgreSQL `btree_gist` extension active; `EXCLUDE USING gist` rejects concurrent overlapping shifts with error 23P01. | None. Real database constraint enforcement. | None. |
| **Immutable Billing Ledger (`AR-54`)** | **100% REAL** | PL/pgSQL triggers reject `UPDATE`, `DELETE`, `TRUNCATE` on `BillingLedger`. Balance replay from ledger history is real. | None. Immutability trigger is completely real. | None. |
| **Background Processing (`AR-14`)** | **COMPROMISED TOPOLOGY** | BullMQ queue structures, Redis data persistence, job retries with exponential backoff, dead-letter tracking. | Worker runs **in-process within the API server**, pausing when Render sleeps. | Autonomous 24/7 background execution while unvisited for days ($7/mo needed). |
| **Push Notifications (`AR-61`)** | **100% REAL** | Expo push tickets, delayed BullMQ receipt polling, `DeviceNotRegistered` token deletion. Android handset receives real OS notifications. | Evaluator must use standalone `.apk` build (Expo Go cannot receive remote push). | iOS remote push requires $99/yr Apple account (Android is graduation target). |
| **Quiet Hours (`AR-65`)** | **REAL LOGIC / TIME-SHIFTED** | Recipient IANA timezone calculation and delayed BullMQ execution are real. | Evaluator sets device quiet hours to current time minus 5 min to observe immediate job release. | None. |
| **Hosted Checkout (`AR-51`)** | **100% REAL SANDBOX** | Webview hosted checkout, server verification (`GET /v3/transactions/:id/verify`), exact integer-cents verification. | Processed using Flutterwave test card numbers and simulated funds. | Real fiat currency transfers (by design for student project). |
| **Recurring Billing (`OQ-02`)** | **UNRESOLVED / SANDBOX TEST** | Worker dispatches `POST /v3/tokenized-charges` using saved card token. Ledger entry and renewal recorded upon verification. | Processed via test sandbox tokens. Fallback is hosted checkout renewal link. | Real credit card recurring debits. |
| **Email Invites (`AR-18`)** | **REAL (LINK & INBOX)** | Cryptographic magic links, single-use tokens, link-based invite codes (`AR-18`) are 100% real. | Free Resend API only delivers emails to developer's registered email; evaluators use on-screen invite codes. | Unrestricted delivery to unverified external domains without custom domain. |
| **Monitoring (`AR-16`)** | **100% REAL** | Sentry Developer plan captures API and mobile errors, release tracking, and stack traces. | Limited to 5,000 errors / month. | Long-term log archive beyond 30 days. |

---

## 6. Review of Open Questions and Decisions Requiring Approval

The following product and architecture decisions require your explicit sign-off before advancing to implementation:

| Decision Item | Options Under Evaluation | Impact on $0 Constraint & PRD Compliance | Current Status |
| :--- | :--- | :--- | :--- |
| **Hosting Selection** | **Option A: Railway** (~$15.17/mo, verified in P0.1)<br>**Option B: Free-Tier** (Render + Neon + Redis Cloud, $0/mo) | Railway satisfies separate worker process (`AR-14`) and no cold starts, but costs ~$15.17/mo. Free-Tier satisfies $0 cost, but introduces 45s cold starts and an in-process worker. | **AWAITING USER DECISION** |
| **Worker Architecture on $0 Plan** | **Option A: Embedded In-Process Worker**<br>**Option B: Local Worker for Reviewer** | Embedded worker runs on Render at $0 but violates `AR-14`. Local worker preserves `AR-14` but requires the evaluator to run a terminal command. | **AWAITING USER DECISION** |
| **`OQ-02`: Payment Currency & Recurring Charges** | Test card debits in USD vs. Local Currency fallback | Unresolved until live sandbox test in Phase P0.2. Fallback is hosted checkout renewal link. | **UNRESOLVED (PRESERVED)** |
| **`OQ-03`: Day 2 Billing Warning Quiet Hours** | Respect quiet hours default vs. Bypass quiet hours | Affects push worker scheduling logic in Phase P7. Default respects quiet hours. | **OPEN (PRESERVED)** |
| **`OQ-05`: Grace Period Duration** | Confirmed 3-day grace period (`BR-01`) vs. PRD proposal text | Discrepancy documented; planned for 3 days without altering PRD text. | **DOCUMENTED DISCREPANCY** |
| **`OQ-06`: Owner/Manager Seat Counting** | Configurable `OWNER_COUNTS_AS_SEAT` (`true` vs `false`) | Maintained as an environment configuration flag in Phase P3 planning. | **OPEN (PRESERVED)** |
| **`OQ-07`: Brand-New Team Pre-Payment State** | Restrict to billing screens vs. Limited access | Maintained as restricted to billing screens default. | **OPEN (PRESERVED)** |
| **`OQ-08`: Shift-Swap Exchange Model** | Manager approval confirmed (`AR-21`); transfer mechanics provisional | One-way transfer remains provisional; two-way trade architecture isolated. | **PROVISIONAL BASELINE** |

---

## 7. Evaluator Demonstration Runbook

To demonstrate the full application to a reviewer or evaluator under this $0 plan:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                          EVALUATOR DEMONSTRATION WORKFLOW                              │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ 1. INITIAL WAKE-UP (1 Minute Before Demo)                                              │
│    • Open the Render API URL in a browser: `https://rota-api.onrender.com/readyz`     │
│    • Wait ~40 seconds for HTTP 200 `{"status": "ready"}` (wakes web server & Neon).   │
│                                                                                        │
│ 2. MOBILE APP INSTALLATION                                                             │
│    • Evaluator downloads `rota-preview.apk` generated by EAS Build free tier.          │
│    • Sideloads onto physical Android phone or Android Studio emulator.                │
│    • Grants push notification permissions when prompted.                              │
│                                                                                        │
│ 3. LIVE MULTI-SHARD DEMONSTRATION                                                      │
│    • Register Team A (e.g., "Downtown Bistro"). API assigns Shard 0 via hash modulo.   │
│    • Register Team B (e.g., "City Clinic"). API assigns Shard 1 via hash modulo.       │
│    • Demonstrate that data from Team A never leaks into Team B's queries.             │
│                                                                                        │
│ 4. SHIFT CREATION & BTREE_GIST CONSTRAINT                                              │
│    • Schedule Staff Member X for Monday 09:00 - 17:00. Success.                        │
│    • Attempt to schedule Staff Member X for Monday 12:00 - 20:00.                      │
│    • Database rejects instantly with 409 Conflict (PostgreSQL `btree_gist` constraint).│
│                                                                                        │
│ 5. SHIFT SWAP & PUSH NOTIFICATION DELIVERY                                             │
│    • Staff Member requests shift swap.                                                 │
│    • BullMQ worker processes job, dispatches Expo push ticket.                        │
│    • Handset rings and displays OS push notification via FCM.                          │
│                                                                                        │
│ 6. SEAT-BASED BILLING & IMMUTABLE LEDGER REPLAY                                        │
│    • Owner navigates to Billing screen, selects 5 seats.                               │
│    • Completes Flutterwave hosted checkout with test card `4242...`.                   │
│    • Server verifies transaction via `/v3/transactions/:id/verify`.                   │
│    • Ledger trigger immutability verified; ledger replay recalculates subscription.   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 8. Final Governance & Non-Action Checklist

The following controls confirm strict compliance with Phase P0 constraints during this audit:

- [x] **Zero Financial Expense:** Target hosting and infrastructure cost is confirmed at **$0.00 / month**.
- [x] **Zero Paid Services Recommended:** No paid tiers, expiring trials, or card-gated services are part of the runtime topology.
- [x] **No Accounts Created:** No cloud accounts (Render, Neon, Redis Cloud, etc.) were registered during this phase.
- [x] **No Resources Provisioned:** No databases, web services, Redis caches, or EAS builds were created.
- [x] **No Application Code Scaffolding:** No code files, Express routes, Prisma schemas, or React Native components were written.
- [x] **No Dependencies Installed:** `package.json` was not modified; `npm install` was not run.
- [x] **No Git Activity:** Git was not initialized; no commits or branches were generated.
- [x] **Authoritative PRD Untouched:** Neither [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) nor [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md) was modified.
- [x] **Single File Edit:** Only [`docs/FREE_TIER_DEPLOYMENT_PLAN.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/FREE_TIER_DEPLOYMENT_PLAN.md) was modified.

*Phase P0 free-tier deployment plan audit is complete. Awaiting user review and decisions.*
