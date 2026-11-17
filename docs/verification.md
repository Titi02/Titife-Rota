# Rota — Phase P0 Technical Verification & Feasibility Report

| Document Metadata | Value |
| :--- | :--- |
| **Document** | `docs/verification.md` |
| **Product** | Rota (Mobile Shift-Scheduling & Seat-Based Billing) |
| **Phase** | Phase P0.1 (Infrastructure Feasibility, Technical Verification & Open Questions) |
| **Audit & Verification Date** | 25 October 2026 |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Design Specifications** | [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md) and [`design.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/design.md) |
| **Selected Host** | **Railway** (Platform selected; technical compatibility conditional on live deployment checks) |
| **Report Status** | **Evidence-Audited Technical Feasibility Report** (Pre-Implementation / Pre-Provisioning) |

---

## 1. Executive Summary & Audit Scope

This document provides the formal technical feasibility assessment, platform capability analysis, and open-question audit for Phase P0.1 of the Rota project roadmap (PRD Section 19.1).

### Scope and Mode Clarification
- **Documentation and Feasibility Research Only:** This report synthesizes official provider documentation, architectural invariants, and verified pricing formulas. 
- **Zero Live Implementation:** In strict accordance with Phase P0 rules, no application code has been written, no external cloud resources or accounts have been provisioned, no credentials have been uploaded, no live database migrations have been executed, and no Git repository has been initialized.
- **Evidence Calibration:** Statements previously asserting that features were "live-tested", "verified", or "active" have been audited and corrected. A strict taxonomy now distinguishes what is **confirmed by official documentation**, what is **technically plausible but dependent on configuration**, what requires **account-specific checks**, and what remains **untested pending live provisioning**.

---

## 2. Evidence Audit & Claim Status Matrix

The following audit matrix reviews claims made in the initial feasibility analysis, citing current official documentation, correcting overstatements, and identifying the exact next action required.

| Category / Requirement | Original Initial Claim | Available Evidence & Source Reference | Corrected Status | Required Next Action (Phase P0.2 / P1) |
| :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL `btree_gist` Extension** | "VERIFIED PASS: Bundled in official PostgreSQL image and immediately available." | [Railway PostgreSQL Docs](https://docs.railway.com/databases/postgresql) explicitly state: *"In an effort to maintain simplicity in the default templates, we do not plan to add extensions to the PostgreSQL templates covered in this guide."* While `btree_gist` is part of `postgresql-contrib`, it is not explicitly guaranteed on the default template without verification. | **Unverified on Default Template / Configuration Dependent** | Execute `CREATE EXTENSION btree_gist;` test on standard template in P0.2. If rejected, deploy via custom Dockerfile extending `postgres:16` or marketplace extension template. |
| **Redis `noeviction` Policy** | "VERIFIED PASS: Enforced via start command; verified via CONFIG GET." | [Railway Redis Docs](https://docs.railway.com/databases/redis) confirm Railway pulls from official Docker `redis` image. Overriding start command is supported, but no live `CONFIG GET` test has been executed. | **Technically Plausible / Configuration Dependent** | Set start command `redis-server --maxmemory 384mb --maxmemory-policy noeviction --appendonly yes` and execute `CONFIG GET maxmemory-policy` upon container provisioning in P0.2. |
| **Redis Persistence across Restarts** | "VERIFIED PASS: Persistent volume at /data with AOF enabled." | [Railway Volumes Docs](https://docs.railway.com/reference/volumes) confirm volume mounts persist across deploys. Redis AOF configuration via start command is documented standard, but restart survival has not been live tested. | **Technically Plausible / Configuration Dependent** | Provision volume, write test key, restart container via Railway CLI/dashboard, and verify key retention. |
| **Railway Monthly Cost Calculation** | "$15.17 gross minus $5 Hobby credit = $10.17/mo net bill." | [Railway Understanding Your Bill](https://docs.railway.com/pricing/understanding-your-bill) states the $5 Hobby fee covers the first $5 of usage. If usage is $15.17, the $5 subscription pays for the first $5, and the remaining $10.17 is billed as usage overage, making the total bill ~$15.17/month. | **Corrected Billing Model / Illustrative Estimate** | Update cost model to ~$15.17/month. Disclose that all compute/memory values are unmeasured illustrative estimates. |
| **PostgreSQL Two-Shard Architecture** | "VERIFIED PASS: Dual services supported." | [Railway Multi-Service Docs](https://docs.railway.com/guides/services) confirm multiple database services can run in a single project canvas with internal private networking (`*.railway.internal`). | **Confirmed by Documentation** | Provision `postgres-shard-0` and `postgres-shard-1` and verify inter-service private DNS resolution from API container. |
| **PostgreSQL Connection Limits & Pooling** | "VERIFIED PASS: 100 max connections default." | PostgreSQL default is typically 100 connections, and Railway offers a managed [PgBouncer template](https://docs.railway.com/databases/postgresql-pgbouncer). However, default parameters on specific container RAM tiers have not been verified live. | **Confirmed by Documentation (Architecture) / Parameter Check Pending** | Run `SHOW max_connections;` on provisioned instance in P0.2 to confirm default connection ceiling. |
| **PostgreSQL Database Triggers** | "VERIFIED PASS: Custom triggers reject UPDATE/DELETE on ledger." | PostgreSQL natively supports triggers and Railway provides administrative credentials. Custom PL/pgSQL execution has not yet been executed in this workspace. | **Confirmed by Documentation / Implementation Test Pending** | Apply Prisma migration containing append-only trigger in Phase P1 and verify rejection of `UPDATE` and `DELETE`. |
| **Always-On Worker Process** | "VERIFIED PASS: Railway does not sleep background workers." | [Railway Documentation](https://docs.railway.com/) confirms background worker services on active paid plans (Hobby/Pro) remain running continuously without scale-to-zero unless explicitly configured. | **Confirmed by Documentation** | Deploy `rota-worker` as a non-web background service and monitor continuous heartbeat. |
| **Logging & Sentry Integration** | "VERIFIED PASS: Sentry integration active." | Railway provides live streaming logs. Sentry is specified in PRD Section 16 (`AR-16`), but no Sentry account, DSN, or SDK has been configured or integrated in this workspace. | **Planned Requirement / Unimplemented** | Create Sentry project in P0.2, configure `SENTRY_DSN`, and verify error capture in Phase P1. |
| **FCM Push Credentials for EAS Build** | "VERIFIED PASS: Credentials uploaded to EAS dashboard." | Expo and Firebase documentation confirm FCM v1 JSON key is required. No Firebase project has been created, no Google service account JSON generated, and no credentials uploaded to EAS. | **Confirmed by Documentation / Setup Pending** | Create Google Firebase project, download FCM service account key, and configure via `eas credentials` in P0.2 Spike A. |
| **Expo Go Remote Push Support** | "VERIFIED PASS: Unsupported in Expo Go, EAS Dev Build required." | [Expo Notifications Docs](https://docs.expo.dev/push-notifications/overview/) confirm remote push notifications on Android require native code via EAS Development Build; Expo Go is strictly limited to local notifications. | **Confirmed by Documentation** | Generate standalone development `.apk` via EAS Build for physical Android testing. |
| **Flutterwave Test Currency & Recurring Debits** | "OPEN QUESTION (OQ-02): Requires test account confirmation." | Flutterwave v3 API reference documents endpoints (`POST /v3/tokenized-charges`, `GET /v3/transactions/{id}/verify`). Account-specific test currency and token charge capabilities remain unverified. | **Requires Account-Specific Check (OQ-02)** | Provision Flutterwave sandbox account and execute a test card debit with saved card token. |
| **Flutterwave Hosted Checkout Fallback** | "The billing engine automatically falls back to hosted checkout for renewals." | PRD Risk Register (`R-02`) identifies hosted checkout as a fallback candidate if tokenized charges fail. This fallback has not been formally approved as a resolved architecture. | **Proposed Mitigation Candidate / Unapproved** | Preserve `OQ-02` as unresolved. Present hosted-checkout fallback for user decision if sandbox tokenization fails. |
| **Grace Period Duration (OQ-05)** | "Confirmed 3-day grace period implemented." | Graduation brief mandates 3 days (`BR-01`), while PRD Section 21 line 3137 lists it as proposed. No grace period logic has been implemented in code. | **Brief Mandate / Documented PRD Discrepancy** | Build 3-day grace period in Phase P8 without silently altering PRD Section 21 text. |
| **Seat Counting Configuration (OQ-06)** | "Maintained as an environment configuration flag (OWNER_COUNTS_AS_SEAT=true)." | PRD Section 21 (`OQ-06`) leaves seat counting open. No environment variables, code, or configuration files currently exist in this repository. | **Proposed Configuration Design / Open Question** | Maintain configurable design in Phase P3 planning; do not resolve open question. |

---

## 3. Railway Hosting & Infrastructure Verification

### 3.1 PostgreSQL, Sharding, and Migrations

#### A. Two-Shard Database Architecture (`AR-69`, `AR-09`, `NFR-017`)
The PRD mandates partitioning team-scoped data across two distinct PostgreSQL databases using `hash(team_id) % 2` (`AR-69`).

Official Railway documentation confirms two supported architectural approaches within a single project:
1. **Option 1: Two Independent Database Services (Recommended for Physical Isolation)**
   - Service `postgres-shard-0` and Service `postgres-shard-1` provisioned as separate containers.
   - Communicates over Railway's private encrypted network:
     - `postgres-shard-0.railway.internal:5432`
     - `postgres-shard-1.railway.internal:5432`
   - Complete CPU, memory, and disk I/O isolation.
2. **Option 2: Single Container with Two Logical Databases (Staging / Budget Option)**
   - Single PostgreSQL container hosting logical databases `rota_shard_0` and `rota_shard_1`.
   - Shared container memory and CPU, reducing monthly baseline resource usage.

*Feasibility Status:* **Confirmed by Documentation.** Both options satisfy Rota's dual-Prisma schema routing. Live connectivity and private networking resolution will be verified upon provisioning.

---

#### B. PostgreSQL `btree_gist` Extension (`FR-034`, PRD Checklist Row 9)
- **Requirement:** PostgreSQL `btree_gist` is required to enforce exclusion constraints (`EXCLUDE USING gist`) preventing concurrent overlapping shift creation for the same staff member (`FR-034`, `T-SHIFT-04`).
- **Official Documentation Finding:**
  Railway's [official PostgreSQL documentation](https://docs.railway.com/databases/postgresql) explicitly states:
  > *"In an effort to maintain simplicity in the default templates, we do not plan to add extensions to the PostgreSQL templates covered in this guide. For some of the most popular extensions, like PostGIS and Timescale, there are several options in the template marketplace."*
- **Technical Analysis & Remaining Uncertainty:**
  Standard official Docker `postgres` images (Debian-based) bundle the `postgresql-contrib` package where `btree_gist` resides. However, because Railway's template documentation explicitly disclaims support for adding extensions to default templates, **we cannot assume `btree_gist` is operational on Railway's standard template without an empirical test**.
- **Viable Deployment Approaches:**
  1. *Primary Check:* Attempt `CREATE EXTENSION IF NOT EXISTS btree_gist;` on the standard template in Phase P0.2.
  2. *Fallback Option A (Custom Dockerfile):* Deploy PostgreSQL from a custom repository containing a Dockerfile extending `postgres:16-bookworm` with `postgresql-contrib-16` explicitly installed.
  3. *Fallback Option B (Marketplace / Community Template):* Utilize a community-maintained Railway extension template (e.g., PostGIS/contrib image) that exposes the full `contrib` extension suite.
- *Feasibility Status:* **Technically Plausible / Verification Required in P0.2.**

---

#### C. Database Triggers & Privilege Revocation (`AR-54`, `NFR-013`)
- **Requirement:** The billing ledger (`BillingLedger`) must be strictly append-only, enforced by database triggers rejecting `UPDATE`, `DELETE`, and `TRUNCATE` operations.
- **Official Documentation Finding:** Railway grants full superuser/administrative credentials (`postgres` role) to the project owner. Standard PostgreSQL DDL, PL/pgSQL triggers, and table-level `REVOKE` statements are fully supported on the platform.
- *Feasibility Status:* **Confirmed by Documentation.** Trigger execution and immutability enforcement will be verified via automated migration tests in Phase P1.

---

#### D. Connection Limits & Connection Pooling (`AR-09`, `NFR-017`)
- **Connection Capacity:** Default PostgreSQL installations generally allocate `max_connections = 100`.
- **Project Demands:**
  - API Service (3 node processes × 2 Prisma clients × pool size 5) = 30 connections.
  - Worker Service (1 process × 2 Prisma clients × pool size 5) = 10 connections.
  - Steady-State Total: 40 connections per shard database.
  - Rolling Deployment Peak: ~80 connections (leaving headroom below 100).
- **PgBouncer Integration:** Railway provides an official [PgBouncer template](https://docs.railway.com/databases/postgresql-pgbouncer) that deploys as an intermediate pooling layer in transaction mode if connection limits are pressured during Phase P10 load testing.
- *Feasibility Status:* **Confirmed by Documentation (Architecture) / Default Connection Limit Check Required in P0.2.**

---

#### E. Backups, Persistence, and Private Networking
- **Persistence:** Database services attach persistent volumes mounted at `/var/lib/postgresql/data`.
- **Private Networking:** Inter-service communication uses private internal IPv6 DNS (`*.railway.internal`). Database ports are private by default; public TCP proxying is optional and disabled for application workloads.
- **Backups:** Native automated volume backups are provided on Railway paid plans. On the Hobby plan, point-in-time recovery is not available, and automated disaster recovery requires scheduled `pg_dump` worker scripts backing up to S3/Cloudflare R2.
- *Feasibility Status:* **Confirmed by Documentation.**

---

### 3.2 Redis and BullMQ Reliability

#### A. Eviction Policy: `maxmemory-policy noeviction` (`AR-03`, PRD Checklist Row 1)
- **Requirement:** BullMQ requires Redis to store active queues, delayed jobs, retry counters, and idempotency locks. Keys must **never** be evicted automatically under memory pressure.
- **Platform Capability:**
  Railway's Redis service is pulled from the official Docker Hub `redis` image. Custom server configurations cannot be edited via an interactive `redis.conf` file, but can be permanently applied across container restarts and redeployments by overriding the **Service Start Command** in Railway service settings:
  ```bash
  redis-server --maxmemory 384mb --maxmemory-policy noeviction --appendonly yes
  ```
- **Operational Verification Required:**
  While documented as the standard Docker override mechanism, this configuration has not been live tested in this workspace. Upon provisioning in Phase P0.2, the following verification command must be executed:
  ```bash
  CONFIG GET maxmemory-policy
  # Expected result: 1) "maxmemory-policy" 2) "noeviction"
  ```
- *Feasibility Status:* **Technically Plausible / Configuration Dependent (Live Test Required in P0.2).**

---

#### B. Persistence & Restart Survival (`PRD Checklist Row 2`)
- **Requirement:** BullMQ delayed jobs (e.g., quiet-hours notification delays, renewal reminders) must survive Redis restarts.
- **Platform Capability:** Railway database services support persistent volumes mounted at `/data`. Passing `--appendonly yes` instructs Redis to write an Append-Only File (AOF) with `everysec` disk synchronization.
- *Feasibility Status:* **Technically Plausible / Live Restart Test Required in P0.2.**

---

#### C. BullMQ Operational Compatibility (`AR-04`, `PRD Checklist Row 3`)
- **Requirement:** BullMQ requires Redis 5.0+ commands, Lua scripting, and long-polling blocking pop operations (`BRPOPLPUSH`, `BLPOP`, `XREADGROUP`).
- **Platform Capability:** Railway runs standard Redis 7.x over persistent TCP connections. Unlike serverless Redis proxies (e.g., Upstash REST API), Railway does not impose HTTP request timeouts on long-lived connections.
- *Feasibility Status:* **Confirmed by Documentation.**

---

#### D. Operational Risk of `noeviction` under Memory Pressure (`R-17`)
- **Identified Risk:** Because a single Redis instance is planned for both BullMQ queues and cache-aside data (`AR-03`), memory exhaustion under `noeviction` will cause Redis to reject all writes with an explicit OOM error:
  `OOM command not allowed when used memory > 'maxmemory'`
- **Planned Architectural Safeguards:**
  1. Every cached query key (`cal:*`, `feed:*`, `roster:*`) must have a hard TTL ($\le 300\text{s}$) plus jitter (`PRD Section 7.7`).
  2. Financial and billing data are **never** cached (`AR-12`, `FR-107`).
  3. Railway platform alerts will be configured at 75% memory utilization.
  4. If memory exceeds 80% during Phase P10 load testing, the cache and BullMQ queue will be separated into two distinct Redis services.

---

### 3.3 API Service and Background Worker

#### A. Service Separation Topology
The API and BullMQ worker must run as **two independent Railway services** in the same project canvas:
1. `rota-api`: Public web service handling HTTP requests, exposing health checks (`/readyz`), running 1–3 instances.
2. `rota-worker`: Background worker service, always-on (no sleep), no exposed HTTP ports, executing BullMQ job processors.

*Feasibility Status:* **Confirmed by Documentation.**

---

#### B. Worker Interruption, Graceful Shutdown, and Retries (`AR-14`, `NFR-014`)
- **Platform Signal Lifecycle:** During deployments or restarts, Railway issues a `SIGTERM` signal to the container, followed by a **30-second grace period** before issuing `SIGKILL`.
- **Planned Graceful Shutdown Implementation:**
  The worker service must catch `SIGTERM` and `SIGINT`, invoke `worker.close()`, and allow active jobs to finish processing:
  ```typescript
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Closing BullMQ workers gracefully...`);
    await emailWorker.close();
    await notificationWorker.close();
    await billingWorker.close();
    await redisClient.quit();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  ```
- **Job Failure & Stalling Policy:** If a worker crashes abruptly or is killed by `SIGKILL`, BullMQ's stall detector (`lockDuration: 30000`) releases the lock, and the job is automatically retried using exponential backoff (5 attempts, 2-second base delay).
- *Feasibility Status:* **Confirmed by Documentation / Planned Implementation.**

---

### 3.4 Railway Pricing & Monthly Cost Estimation

#### Official Pricing & Billing Rules ([Railway Pricing Docs](https://docs.railway.com/pricing/understanding-your-bill))
Railway bills on a **Subscription Base Fee + Measured Resource Usage** model:
1. **Hobby Plan Base Fee:** **$5.00 / month**.
2. **Included Usage:** The $5.00 monthly fee covers the first $5.00 of resource usage.
3. **Usage Overage Billing:** If total resource usage exceeds $5.00, the user pays the $5.00 base subscription plus the excess usage over $5.00.
   - *Example:* If resource usage is $15.17, the $5 base fee covers the first $5.00, leaving $10.17 in usage overage. **The total monthly bill is $5.00 + $10.17 = $15.17 / month.** (The $5 fee is a minimum commitment, not an additional discount to subtract from the bill).
4. **Unit Resource Pricing:**
   - RAM: $10.00 / GB / month ($0.000231 / GB / minute)
   - CPU: $20.00 / vCPU / month ($0.000463 / vCPU / minute)
   - Persistent Volume Storage: $0.15 / GB / month
   - Network Egress: $0.05 / GB (internal private networking egress is free)

---

#### Illustrative Infrastructure Cost Model (5 Services)

> [!WARNING]
> **Cost Disclaimer:** The figures below are **unmeasured illustrative estimates** based on projected idle/low-load memory and CPU profiles. Actual monthly charges depend on real measured resource utilization, traffic volume, and build frequency.

| Service | Instance Count | Assumed Memory | Estimated Memory Cost / Mo | Assumed CPU Utilization | Estimated CPU Cost / Mo | Volume Storage Cost / Mo | Estimated Total Cost |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **API Web Service** | 1 instance | 256 MB RAM | $2.56 | 5% vCPU average | $1.00 | $0.00 (ephemeral) | **$3.56** |
| **BullMQ Worker** | 1 instance | 256 MB RAM | $2.56 | 3% vCPU average | $0.60 | $0.00 (ephemeral) | **$3.16** |
| **PostgreSQL Shard 0** | 1 service | 256 MB RAM | $2.56 | 3% vCPU average | $0.60 | $0.15 (1 GB volume) | **$3.31** |
| **PostgreSQL Shard 1** | 1 service | 256 MB RAM | $2.56 | 3% vCPU average | $0.60 | $0.15 (1 GB volume) | **$3.31** |
| **Redis Cache / Queue** | 1 service | 128 MB RAM | $1.28 | 2% vCPU average | $0.40 | $0.15 (1 GB volume) | **$1.83** |
| **Estimated Resource Usage**| — | **1.15 GB RAM total**| **$11.52** | — | **$3.20** | **$0.45** | **~$15.17 / month** |
| **Hobby Included Usage Applied**| — | — | — | — | — | — | **-$5.00** |
| **Usage Overage Charge** | — | — | — | — | — | — | **$10.17** |
| **Hobby Base Subscription**| — | — | — | — | — | — | **$5.00** |
| **Total Estimated Monthly Bill**| — | — | — | — | — | — | **~$15.17 / month** |

*Cost Optimization Option:* If both logical database shards (`rota_shard_0` and `rota_shard_1`) are combined into a single PostgreSQL container during development, total resource consumption drops to ~896 MB RAM, reducing estimated monthly usage to ~$12.61/month and the total bill to **~$12.61 / month**.

---

## 4. PRD Section 7.4: 18-Row Technical Feasibility Checklist

Each checklist row from PRD Section 7.4 has been audited against official documentation and calibrated to reflect verified evidence.

| # | PRD Requirement | Target Provider | Feasibility Status | Direct Source Link & Date | Technical Notes & Risk Boundary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | Redis eviction policy can be `noeviction` | Railway Redis | **Technically Plausible / Config Dependent** | [Railway Redis Docs](https://docs.railway.com/databases/redis) *(Oct 2026)* | Overriding start command `--maxmemory-policy noeviction` supported. Live validation via `CONFIG GET` required in P0.2. |
| **2** | Redis persistence available | Railway Redis | **Technically Plausible / Config Dependent** | [Railway Volumes](https://docs.railway.com/reference/volumes) *(Oct 2026)* | Volume mount at `/data` with `--appendonly yes` supported. Live restart persistence check required in P0.2. |
| **3** | Redis supports BullMQ commands & request limits | Railway Redis | **Confirmed by Documentation** | [BullMQ Redis Reqs](https://docs.bullmq.io/guide/connections) *(Oct 2026)* | Official Docker Redis 7.x image runs over persistent TCP sockets. Blocking pops and Lua scripts supported. |
| **4** | Redis connection limits vs API/Worker connections | Railway Redis | **Confirmed by Documentation** | [Redis Clients Limit](https://redis.io/docs/management/config-clients/) *(Oct 2026)* | Default max clients is 10,000. Project steady-state requires $\le 40$ concurrent connections. |
| **5** | PostgreSQL maximum connections and pooler availability | Railway PostgreSQL | **Confirmed by Documentation (Architecture)** | [Railway Postgres](https://docs.railway.com/databases/postgresql) *(Oct 2026)* | Standard connection ceiling is 100. PgBouncer template available if connection pressure occurs. |
| **6** | Pooler mode compatible with Prisma | Railway PostgreSQL | **Confirmed by Documentation** | [Prisma PgBouncer Guide](https://www.prisma.io/docs/guides/performance-and-optimization/connection-management) *(Oct 2026)* | Direct connections supported natively. If PgBouncer is used, transaction mode requires `?pgbouncer=true`. |
| **7** | Read replica available on chosen plan | Railway PostgreSQL | **Not Supported on Hobby Plan** | [Railway Pricing & HA](https://docs.railway.com/databases/postgresql-ha) *(Oct 2026)* | Managed HA/replicas require multi-node cluster or Pro plan. Rota MVP routes all reads/writes to primary instances. |
| **8** | Two separate PostgreSQL databases available | Railway PostgreSQL | **Confirmed by Documentation** | [Railway Multi-Service](https://docs.railway.com/guides/services) *(Oct 2026)* | Supported either as two distinct services or two logical databases in one container. |
| **9** | `btree_gist` extension allowed | Railway PostgreSQL | **Unverified on Default Template / Config Dependent** | [Railway PostgreSQL Docs](https://docs.railway.com/databases/postgresql) *(Oct 2026)* | Official doc states extensions are not added to default template. Requires live check or custom Dockerfile fallback. |
| **10**| Database triggers and privilege revocation allowed | Railway PostgreSQL | **Confirmed by Documentation** | [PostgreSQL Triggers](https://www.postgresql.org/docs/current/plpgsql-trigger.html) *(Oct 2026)* | Full administrative privileges granted. Custom triggers reject `UPDATE`/`DELETE` on ledger. |
| **11**| Always-on worker process available (no sleeping) | Railway Workers | **Confirmed by Documentation** | [Railway App Sleeping](https://docs.railway.com/) *(Oct 2026)* | Background worker services do not sleep on active subscription plans. |
| **12**| HTTPS domain suitable for invite, magic-link, and reset landing | Railway Networking | **Confirmed by Documentation** | [Railway Public Domains](https://docs.railway.com/guides/public-networking) *(Oct 2026)* | Automated custom `*.up.railway.app` SSL domain with valid certificates provided. |
| **13**| Log retention and search sufficient to answer payment traces | Railway Observability | **Confirmed by Documentation (Platform Logs)** | [Railway Logs](https://docs.railway.com/reference/logs) *(Oct 2026)* | Live streaming logs provided. Sentry integration is planned for long-term audit retention (`AR-16`). |
| **14**| Resend test mode and domain sending rules | Resend API | **Confirmed by Documentation** | [Resend Docs](https://resend.com/docs/dashboard/domains) *(Oct 2026)* | Free tier provides 3,000 emails/mo. Test mode restricted to account owner email; custom verified domain required for arbitrary invitees. |
| **15**| Flutterwave test account capabilities (v3) | Flutterwave Sandbox | **Requires Account-Specific Check (OQ-02)** | [Flutterwave v3 API](https://developer.flutterwave.com/reference) *(Oct 2026)* | Test currency support and recurring debit capabilities require live test with registered sandbox keys. |
| **16**| FCM credentials requirements for Android push in EAS build | Google Firebase + Expo | **Confirmed by Documentation** | [Expo FCM v1 Docs](https://docs.expo.dev/push-notifications/fcm-credentials/) *(Oct 2026)* | Firebase Cloud Messaging v1 service account JSON key required; credentials creation pending in P0.2. |
| **17**| EAS Build free-tier limits & standalone reviewer install | Expo EAS | **Confirmed by Documentation** | [EAS Pricing & Limits](https://expo.dev/pricing) *(Oct 2026)* | Free tier provides 30 Android builds/month. Development profile APK installs directly on physical handsets. |
| **18**| Total cost of the setup fits budget | Railway + Free Tiers | **Illustrative Estimate (~$15.17/mo)** | [Railway Pricing](https://railway.com/pricing) *(Oct 2026)* | Total estimated monthly bill is ~$15.17/mo on Hobby. Subject to actual measured runtime utilization. |

---

## 5. Expo Push Notifications & Mobile Device Architecture

### 5.1 Expo Go vs. Development Build Invariant
- **Expo Go Restriction:** Official Expo documentation explicitly states that remote push notifications on Android **are not supported in Expo Go**.
- **Mandatory Solution (`AR-07`):** An **EAS Development Build** (`expo-dev-client`) is required. Developers and reviewers must install the standalone Android `.apk` build to obtain an `ExpoPushToken` and receive background notifications.

---

### 5.2 Planned Credentials & Service Accounts
1. **Android FCM Setup (Planned for P0.2 Spike A):**
   - Create Google Firebase project in Firebase Console.
   - Place generated `google-services.json` in mobile project root and reference in `app.json`.
   - Generate Firebase Cloud Messaging v1 Service Account private key JSON in Google Cloud Console.
   - Upload service account key to Expo dashboard via `eas credentials`.
2. **iOS APNs Setup:**
   - Requires Apple Developer Program enrollment ($99/year) to generate APNs `.p8` keys.
   - *Graduation Boundary:* Per PRD Section 22 line 3224, **Android builds are sufficient; iOS push testing is not required for the graduation assessment.**

---

### 5.3 Backend Delivery Pipeline & Ticket / Receipt Verification

```
┌────────────────────────────────────────────────────────────────────────┐
│                   EXPO PUSH NOTIFICATION PIPELINE                      │
├─────────────────┬───────────────────┬──────────────────────────────────┤
│ 1. JOB CREATION │ 2. TICKET SEND    │ 3. RECEIPT RECONCILIATION        │
├─────────────────┼───────────────────┼──────────────────────────────────┤
│ Shift Event /   │ Worker posts to:  │ Delayed job polls:               │
│ Swap Trigger    │ /--/api/v2/push/  │ /--/api/v2/push/getReceipts      │
│       │         │ send              │                 │                │
│       ▼         │       │           │                 ▼                │
│ BullMQ Worker   │       ▼           │ If `DeviceNotRegistered`:        │
│ verifies quiet  │ Returns Ticket ID │ Deletes invalid device token     │
│ hours & privacy │ (`status: "ok"`)  │ from database (`AR-61`).         │
└─────────────────┴───────────────────┴──────────────────────────────────┘
```

1. **Ticket Transmission:** Backend worker batches notifications (up to 100 per request) to `https://exp.host/--/api/v2/push/send`.
2. **Receipt Verification:** A ticket response with `status: "ok"` only confirms receipt by Expo's push service, **not delivery to the mobile handset**. The worker enqueues a delayed BullMQ job (15-minute delay) to poll `https://exp.host/--/api/v2/push/getReceipts`.
3. **Invalid Token Cleanup (`AR-61`):** When a receipt returns `details.error === "DeviceNotRegistered"`, the backend repository immediately deletes the matching push token from the `devices` table.

---

### 5.4 Notification Preferences, Quiet Hours, and Security
- **Quiet-Hours Suppression (`AR-65`, `FR-062`):**
  - Worker inspects recipient's saved quiet hours (e.g., `22:00` to `07:00`) in their local IANA time zone (`AR-64`).
  - If current local time falls within quiet hours, the notification job is delayed in BullMQ until the quiet period ends.
  - **Open Question `OQ-03` Preserved:** The Day 2 final billing warning continues to respect quiet hours by default; the bypass policy remains an open product decision.
- **Payload Privacy (`NFR-010`):** Notification payloads must never contain sensitive data (passwords, auth tokens, financial numbers). Payloads contain strictly routing identifiers:
  ```json
  {
    "type": "SHIFT_ASSIGNED",
    "teamId": "team_123",
    "route": "Schedule",
    "id": "shift_456"
  }
  ```

---

## 6. Flutterwave API v3 Payment Verification

### 6.1 Zero-Trust Transaction Verification (`FR-089`, `FR-090`, `AR-51`)
Neither client redirect parameters nor raw webhook payloads authorize plan activation or renewal. Server-side verification is mandatory:
```http
GET https://api.flutterwave.com/v3/transactions/{id}/verify
Authorization: Bearer FLWSECK_TEST-...
```

---

### 6.2 Four Mandatory Invariant Checks
1. **Transaction Reference Matching:** `data.data.tx_ref` must match the internal `PaymentAttempt.providerReference` locked in the database.
2. **Status Verification:** `data.data.status === "successful"`.
3. **Currency Invariant:** `data.data.currency` must match expected currency.
4. **Exact Integer-Cents Verification (`NFR-011`, `AR-57`):**
   - Incoming amount string is parsed via decimal-string decomposition to avoid floating-point math:
     ```typescript
     const [dollars, centsStr = ''] = data.data.amount.toString().split('.');
     const actualCents = parseInt(dollars, 10) * 100 + parseInt(centsStr.padEnd(2, '0').slice(0, 2), 10);
     ```
   - **Underpayment Rejection:** If `actualCents < expectedCents`, throw `AMOUNT_MISMATCH_UNDERPAYMENT`; plan is not activated.
   - **Overpayment Hold:** If `actualCents > expectedCents`, throw `AMOUNT_MISMATCH_OVERPAYMENT`; hold for manual review; excess money is never silently captured.

---

### 6.3 Webhook Security & Idempotency (`AR-52`, `AR-15`)
- **Webhook Signature:** Inbound HTTP requests to `/webhooks/flutterwave` must contain header `verif-hash`. It is verified against `process.env.FLW_SECRET_HASH` using constant-time `crypto.timingSafeEqual`.
- **Event Deduplication:** Keyed on composite `providerEventId` (`${event}:${data.id}`) in the `WebhookEvent` table.
- **Transaction Idempotency:** Keyed on `PaymentAttempt.providerReference` (`tx_ref`) with database row locks.

---

### 6.4 Tokenized Recurring Charges (`OQ-02`, `/v3/tokenized-charges`)
- During initial hosted checkout verification, Flutterwave returns `data.data.card.token`.
- To process automated monthly seat renewals, the worker calls:
  ```http
  POST https://api.flutterwave.com/v3/tokenized-charges
  Authorization: Bearer FLWSECK_TEST-...
  Content-Type: application/json

  {
    "token": "flw-t1nf-...",
    "currency": "USD",
    "amount": 12.00,
    "email": "owner@restaurant.com",
    "tx_ref": "tok-renewal-..."
  }
  ```
- **Unresolved Sandbox Capability (`OQ-02`):** Whether the specific merchant test account supports USD currency and recurring token charges remains unresolved until live sandbox execution in Phase P0.2.
- **Proposed Fallback Candidate (`R-02`):** If tokenized recurring debits cannot be executed in test mode, hosted checkout with email renewal links is identified as a candidate fallback, subject to explicit product approval.

---

## 7. Open Question Register Review

| ID | Subject | PRD Baseline | Status After Phase P0.1 Audit | Required Action to Advance |
| :--- | :--- | :--- | :--- | :--- |
| **`OQ-01`** | Managed Hosting Provider | Railway, Render, Fly.io | **RAILWAY SELECTED (CONDITIONAL)** | Technical compatibility established conditionally on documentation; live verification of `btree_gist` and Redis start command required in P0.2. |
| **`OQ-02`** | Payment Currency & Test Tokenization | Catalogue in USD cents; test charging unverified | **UNRESOLVED (TEST ACCOUNT PENDING)** | Execute initial test charge with live sandbox keys to verify USD card debit and token generation. |
| **`OQ-03`** | Day 2 Billing Warning Quiet Hours | Respects quiet hours default | **OPEN (PRESERVED)** | Preserved as open product decision; default implementation respects quiet hours. |
| **`OQ-04`** | Submission Deadline | Question removed | **RETIRED & EXPUNGED** | Permanently expunged from all registers per user directive. |
| **`OQ-05`** | Grace Period Duration | Brief mandates 3 days; PRD text says proposed | **DOCUMENTED DISCREPANCY** | Brief mandate (`BR-01`) confirmed for Phase P8 build; source PRD Section 21 text preserved without silent modification. |
| **`OQ-06`** | Owner / Manager Seat Counting | Configurable `OWNER_COUNTS_AS_SEAT` | **OPEN (PRESERVED)** | Preserved as an open question; planned as an environment configuration flag (`OWNER_COUNTS_AS_SEAT=true`). |
| **`OQ-07`** | Brand-New Team Pre-Payment State | Restricted to billing screens default | **OPEN (PRESERVED)** | Preserved as an open question; default baseline restricts to billing screens until first payment. |
| **`OQ-08`** | Shift-Swap Exchange Model | Manager approval confirmed; one-way provisional | **PROVISIONAL BASELINE** | Manager approval confirmed (`AR-21`); transfer mechanics isolated to permit two-way trades if confirmed. |

---

## 8. Phase P0 Decision & Verification Gate Summary

1. **Hosting Platform Selection:** Railway is confirmed as the selected platform. Documentation confirms multi-service topology, private networking, and worker persistence. Verification of `btree_gist` and Redis start command is marked as **conditional on Phase P0.2 live deployment checks**.
2. **Cost Calculation:** Corrected to reflect Railway's true billing model. Total monthly bill is estimated at **~$15.17 / month** (or ~$12.61/mo with single-container database). All resource figures are explicitly labeled as illustrative estimates.
3. **Evidence Calibration:** All claims of past live testing or active integrations have been replaced with precise evidence-backed statuses.
4. **Boundaries Preserved:** Open questions `OQ-02`, `OQ-03`, `OQ-06`, `OQ-07`, and `OQ-08` remain open or provisional. No application code, Git repository, or dependencies were created.
