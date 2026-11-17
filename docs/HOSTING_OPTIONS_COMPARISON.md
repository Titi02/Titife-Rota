# Rota — Hosting Architecture Comparison Report

| Document Metadata | Value |
| :--- | :--- |
| **Document** | `docs/HOSTING_OPTIONS_COMPARISON.md` |
| **Product** | Rota (Mobile Shift-Scheduling & Seat-Based Billing) |
| **Context** | Bootcamp Graduation Project (Showcase & Evaluator Demonstration) |
| **Primary Constraint** | **Strict $0.00 / month ongoing infrastructure budget** |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Reference Artifacts** | [`docs/verification.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/verification.md) & [`docs/FREE_TIER_DEPLOYMENT_PLAN.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/FREE_TIER_DEPLOYMENT_PLAN.md) |
| **Evaluation Date** | 25 October 2026 |
| **Status** | **Architectural Decision Analysis** (Pre-Implementation / Planning Only) |

---

## 1. Executive Summary & Objective

The objective of this report is to evaluate two candidate hosting options for **Rota** under a non-negotiable **$0.00/month ongoing infrastructure budget**:

- **Option A:** **Railway Free Plan** ($0/month base subscription with a $1.00 monthly resource usage credit).
- **Option B:** **Multi-Provider Specialized Free Stack** (Render Free Web Service + Neon Free Serverless PostgreSQL + Redis Cloud Free Tier).

### Core Evaluative Finding
- **Option A (Railway Free Plan) is mathematically unviable for a continuous or dependable showcase.** Railway bills second-by-second for allocated memory and CPU. Even a stripped-down single instance consuming 256 MB RAM ($2.50/mo) exhausts the $1.00 monthly credit in **under 12 days**; running Rota's required multi-service topology (API + 2 database shards + Redis) burns the $1.00 credit in **less than 48 hours**. Once credits run out, Railway forcibly stops all services, leaving the portfolio project completely offline for the remainder of the month.
- **Option B (Render + Neon + Redis Cloud) realistically achieves perpetual $0.00 hosting.** It decouples workloads across specialized providers that do not bill against a tiny shared monetary credit: Render provides 750 free instance hours/month (enough to run 1 web service 24/7/365), Neon provides persistent serverless databases with `btree_gist`, and Redis Cloud provides 30 MB with zero per-command charges.
- **The Core Trade-off:** Option B requires accepting **cold starts (35–50s on initial wake-up)** and co-locating the BullMQ worker in-process for cloud deploys (with separate-process execution demonstrated locally).

---

## 2. In-Depth Side-by-Side Architectural Comparison

### 2.1 API Hosting, Memory, CPU, and Sleep Behavior

| Evaluation Factor | Option A: Railway Free Plan | Option B: Render Free Web Service |
| :--- | :--- | :--- |
| **Base Subscription** | **$0.00 / month** | **$0.00 / month** |
| **Monthly Credit / Hours** | **$1.00 resource credit / month** (does not roll over). | **750 free instance hours / month** per workspace pool. |
| **Allocated Resources** | Up to 1 vCPU, 0.5 GB (512 MB) RAM per service. | 0.1 vCPU (shared), 512 MB RAM. |
| **Sleep / Idle Behavior** | Continuous by default (Serverless scale-to-zero is optional). However, continuous execution **drains the $1 credit rapidly**. | **Spins down after 15 minutes of inactivity** (no HTTP traffic). |
| **Monthly Uptime Capacity** | **~2 to 9 days per month total.** Once the $1 credit is spent, Railway takes the container offline until the next month. | **24/7/365 availability.** 750 hours exceeds the maximum calendar month duration (744 hours), ensuring the service never expires mid-month. |
| **Cold Start Latency** | None while credits remain; **Infinite (offline)** once credits expire. | **35 to 50 seconds** on the first request after 15 minutes of idle time. Warm requests return in $< 150\text{ms}$. |
| **Official Documentation** | [Railway Plans](https://docs.railway.com/pricing/plans) *(Oct 2026)* | [Render Free Plans](https://render.com/docs/free) *(Oct 2026)* |

---

### 2.2 Independent Background Worker Support & BullMQ Compatibility

| Evaluation Factor | Option A: Railway Free Plan | Option B: Multi-Provider Free Stack |
| :--- | :--- | :--- |
| **Independent Worker Service (`AR-14`)** | **Supported as a service, but unaffordable.** Deploying a second service (`rota-worker`) doubles memory consumption, burning the $1.00 credit twice as fast (~24–36 hours). | **Not available as a separate free cloud service.** Render background workers require a paid Starter plan ($7.00/month). |
| **Proposed Free Architecture** | Run API + Worker as separate containers until $1 credit is consumed. | **Demonstration Compromise:** Co-locate BullMQ worker **in-process inside the Express API container** for cloud demos. Evaluators verify true process isolation (`AR-14`) by running `npm run worker:dev` locally. |
| **Worker Inactivity Behavior** | Worker stops when account runs out of credit. | Worker processes queue jobs whenever API is awake; pauses when Render sleeps after 15 min idle. |
| **PRD Compliance (`AR-14`)** | Compliant for 2 days, then completely offline. | Non-compliant on cloud (co-located); fully compliant when running worker locally. |

---

### 2.3 PostgreSQL Storage, Sharding, Pooling, and `btree_gist`

| Evaluation Factor | Option A: Railway PostgreSQL | Option B: Neon Serverless PostgreSQL |
| :--- | :--- | :--- |
| **Two-Shard Architecture (`AR-69`)** | Multi-service canvas supports dual instances, but each instance consumes RAM/disk that exhausts the $1 credit in hours. | **100% Viable at $0.** Neon permits up to **100 free projects** per account. Rota provisions Project 1 (`rota-shard-0`) and Project 2 (`rota-shard-1`) with true physical isolation. |
| **Database Storage Limit** | 0.5 GB (500 MB) volume storage per service on Free plan. | **1 GB storage per project** (2 GB total across both shards). |
| **Extension `btree_gist` (`FR-034`)** | **Unverified / Disclaimed.** Railway docs state extensions are not added to default templates; custom Dockerfile required. | **Verified Native Support.** `btree_gist` runs natively on Neon Free Tier via `CREATE EXTENSION btree_gist;`. |
| **Connection Pooling** | Default ceiling ~100 connections. PgBouncer requires a separate service container (drawing from $1 credit). | Built-in PgBouncer pooling endpoint included on every database connection string (`-pooler`). |
| **Compute & Sleep Behavior** | Always-on, consuming the $1 credit continuously. | **Scales to zero after 5 minutes of inactivity.** Wakes automatically in ~500ms–1.2s upon inbound query. |
| **Compute Limits** | Hard-capped by $1.00 credit pool. | **100 Compute Unit (CU) hours per month** (~1,200 active 5-minute sessions). |
| **Data Retention** | Persists while account is active; deleted if abandoned. | Retained indefinitely without arbitrary 30-day deletion. |
| **Official Documentation** | [Railway Databases](https://docs.railway.com/databases/postgresql) *(Oct 2026)* | [Neon Free Tier](https://neon.com/docs/introduction/plans#free-plan) *(Oct 2026)* |

---

### 2.4 Redis Availability, Connection Limits, and Memory Quotas

| Evaluation Factor | Option A: Railway Redis Template | Option B: Redis Cloud (Redis Ltd.) Fixed Free Tier |
| :--- | :--- | :--- |
| **Service Model** | Self-hosted Redis container running on Railway compute. | Fully managed cloud Redis database. |
| **Cost & Credit Impact** | Consumes part of the $1.00 credit (~$0.64 - $1.28/mo), accelerating the shutdown of the entire project. | **Strictly $0.00 / month.** Completely independent of compute credits. |
| **Memory Limit** | Up to 512 MB (shared against Free plan limit). | **30 MB memory limit.** |
| **Connection Limit** | Standard Redis default (~10,000). | **30 concurrent connections maximum.** |
| **Per-Command Billing** | None. | **None.** (Unlike Upstash, which caps at 500k commands/mo and burns out in days under BullMQ polling). |
| **BullMQ Compatibility** | Native TCP, full command set, blocking pops supported. | Native persistent TCP (`rediss://...`), full Lua scripting, blocking pops supported. Requires strict pruning (`removeOnComplete: 20`). |
| **Official Documentation** | [Railway Redis](https://docs.railway.com/databases/redis) *(Oct 2026)* | [Redis Cloud Pricing](https://redis.io/pricing/) *(Oct 2026)* |

---

### 2.5 Cold Starts, Uptime, Reliability, and Demo Experience

| Factor | Option A: Railway Free Plan | Option B: Multi-Provider Free Stack |
| :--- | :--- | :--- |
| **Demo Day Reliability** | **Extremely Low / Unpredictable.** If an evaluator tests on day 15 of the month, the app will likely be completely offline due to credit exhaustion. | **High / Predictable.** The service is available 24/7/365 regardless of the day of the month. |
| **First-Request Experience** | Fast (<200ms) **if and only if** credits remain; completely broken (502 / connection refused) once credits expire. | Requires a **35–50 second cold start** on first load after 15 min idle. Once awake, API responds in $< 150\text{ms}$. |
| **Evaluator Workaround** | None (requires account owner to enter credit card and pay). | Runbook provides a wake-up link (`/readyz`) to warm up Render and Neon 1 minute before demonstration. |

---

### 2.6 Credit Cards, Billing Safeguards, and Exhaustion Behavior

| Factor | Option A: Railway Free Plan | Option B: Multi-Provider Free Stack |
| :--- | :--- | :--- |
| **Credit Card Required?** | **No for initial 30-day trial / Free plan**, BUT keeping services alive beyond a few days requires upgrading to Hobby ($5/mo) with a mandatory post-paid card. | **Strictly NO credit card required** across Render, Neon, and Redis Cloud. |
| **Auto-Billing / Debt Risk** | **Moderate to High.** If a card is added to prevent service suspension, Railway charges for all usage overages automatically. | **Zero Risk.** Because no payment details are entered, accounts cannot incur debt, surprise bills, or involuntary charges. |
| **Exhaustion Behavior** | When $1.00 is reached, Railway **shuts down all workloads** and services go offline. | When Render 750 hours are reached (impossible with 1 web service), it idles. When Neon 100 CU-hours are reached, compute suspends. Neither charges. |

---

### 2.7 Setup Complexity, Number of Services, and Maintenance

| Factor | Option A: Railway Free Plan | Option B: Multi-Provider Free Stack |
| :--- | :--- | :--- |
| **Number of Dashboards** | **1 Dashboard** (Railway Project Canvas). | **3 Dashboards** (Render for Web API, Neon for Postgres Shards, Redis Cloud for Redis). |
| **Internal Networking** | Private internal DNS (`*.railway.internal`). | Public encrypted TLS endpoints (`rediss://`, `postgres://...sslmode=require`). |
| **Initial Setup Effort** | Low (~15 minutes). | Moderate (~35 minutes to configure connection strings across 3 dashboards). |
| **Maintenance Burden** | **High & Stressful.** Must constantly monitor remaining credit balance and redeploy after shutdowns. | **Low & Set-and-Forget.** Runs perpetually within free allowances without manual credit replenishment. |

---

## 3. PRD Requirement Compliance Matrix

The table below contrasts how each option satisfies, compromises, or fails Rota's authoritative PRD requirements under a strict $0 budget:

| PRD Requirement | Option A: Railway Free Plan ($1 credit) | Option B: Render + Neon + Redis Cloud ($0) | Architectural Verdict |
| :--- | :--- | :--- | :--- |
| **Dual-Shard Architecture (`AR-69`, Sec 7.1)** | **Fails at $0:** 2 database services exceed the $1 credit in ~48 hours. | **Fully Satisfied:** 2 independent Neon projects provide real physical compute & storage isolation. | **Option B is Superior** |
| **Exclusion Constraint `btree_gist` (`FR-034`)** | **Unverified:** Default template disclaims extension additions. | **Fully Satisfied:** Native extension support on Neon free tier. | **Option B is Superior** |
| **Immutable Ledger Triggers (`AR-54`)** | **Satisfied:** Superuser triggers supported until container shutdown. | **Fully Satisfied:** PostgreSQL PL/pgSQL triggers supported natively. | **Tie** |
| **Independent Worker Process (`AR-14`)** | **Fails at $0:** Worker service forces credit exhaustion in <2 days. | **Compromised:** In-process co-location on cloud; separate process demonstrated locally. | **Option B Compromise** |
| **Sub-500ms P95 API Latency (`NFR-001`)** | **Fails at $0:** Offline for most of the month. | **Compromised:** 35–50s cold start from idle; $< 150\text{ms}$ while warm. | **Option B Compromise** |
| **Redis Queues & Locks (`AR-03`, `AR-04`)** | **Fails at $0:** Shuts down with compute exhaustion. | **Satisfied with Constraints:** 30 MB memory ceiling requires aggressive job pruning. | **Option B is Superior** |
| **Zero Mobile Secrets (`NFR-010`)** | **Fully Satisfied:** Mobile communicates strictly over authenticated HTTPS. | **Fully Satisfied:** Mobile communicates strictly over authenticated HTTPS. | **Tie** |
| **EAS Android Build & Push (`AR-07`, `AR-61`)** | **Fully Satisfied:** Built via Expo EAS free tier (30 builds/mo). | **Fully Satisfied:** Built via Expo EAS free tier (30 builds/mo). | **Tie** |

---

## 4. Evaluative Recommendation

### Definitive Recommendation: **Option B (Render + Neon + Redis Cloud)**

For a student graduation showcase constrained to a **strict $0.00/month ongoing budget**, **Option A (Railway Free Plan) is not viable**. The mathematical reality of Railway's $1.00 monthly resource credit makes it impossible to run a distributed multi-service application (Express API + 2 PostgreSQL Shards + Redis) for more than 48 hours. Presenting a portfolio project that is guaranteed to go offline mid-month defeats the purpose of a showcase.

**Option B is the only realistic zero-cost architecture.** While it requires two transparent engineering compromises—accepting cold starts and running the background worker in-process during cloud demos—it provides **perpetual 24/7/365 availability**, real physical two-shard database isolation, native `btree_gist` support, and zero credit-card exposure.

---

## 5. Required Architectural Decisions for User Approval

Before implementation begins, the user must formally approve the following decisions:

1. **Adopt Option B as the Official Hosting Strategy:** Formally diverge from the Railway hosting baseline established in [`docs/verification.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/verification.md) to guarantee $0.00/month ongoing expenditure.
2. **Accept Worker In-Process Co-location for Cloud Demos:** Authorize running the BullMQ worker in-process inside the Express web container on Render, while maintaining separate process entry points (`apps/api` and `apps/worker`) for local demonstration.
3. **Accept Cold Starts on First Request:** Accept 35–50 second container wake-ups on idle requests, mitigated by an on-screen mobile loading indicator.
4. **Preserve Open Questions:** Confirm that `OQ-02`, `OQ-03`, `OQ-05`, `OQ-06`, `OQ-07`, and `OQ-08` remain open and provisional as documented in the PRD.
