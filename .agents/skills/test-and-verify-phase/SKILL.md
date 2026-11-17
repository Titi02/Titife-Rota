---
name: test-and-verify-phase
description: >-
  Operational runbook for executing phase gate reviews and verifying roadmap deliverables (P0 to P12).
  Use when validating phase completion criteria, compiling test reports, checking PRD acceptance criteria,
  and verifying Section 22 Requirement Traceability Matrix evidence.
---

# Phase Gate Review and Verification Skill

This skill provides step-by-step procedures for conducting phase gate verification and compiling evidence across phases P0 through P12.

---

## 1. Phase Gate Verification Workflow

Before declaring any implementation phase complete:
1. **Identify Required Deliverables:** Inspect Section 19 for the active phase and extract all mandatory deliverables and tests.
2. **Execute Test Runner:** Run the automated test suite mapped to the phase. Inspect output and confirm exit code is 0:
   ```bash
   npm test -- --runInBand
   ```
3. **Verify Requirement Traceability:** Check that every requirement (`AR-xx`, `BR-xx`) mapped to this phase in Section 22 has passing test evidence or verified artifacts.
4. **Compile Phase Report:** Output a structured summary containing:
   - Phase ID and Title.
   - List of completed deliverables.
   - Test execution results (tests passed, failures, duration).
   - Traceability confirmation.
   - Remaining open questions or blockers.

---

## 2. Phase-by-Phase Checklist & Deliverables Reference

- **Phase P0 (Provider Verification):**
  - Verify Flutterwave API v3 test account capabilities, supported test currencies, and tokenized charge support (`OQ-02`).
  - Verify Redis noeviction hosting support (`OQ-01`).
  - Document all 18 checklist rows in PRD Section 7.4.
- **Phase P1 (Backend Foundation):**
  - Verify dual PostgreSQL databases and Prisma directory/shard schemas.
  - Run `T-ISO-10` (shard isolation) and `T-RYW-01` to `T-RYW-04` (read-your-own-writes primary pinning).
- **Phase P2 (Queues & Idempotency):**
  - Verify BullMQ queue topology and exponential backoff (`T-JOB-01` to `T-JOB-03`).
  - Verify idempotency middleware with Redis locks (`T-IDEM-01` to `T-IDEM-04`).
- **Phase P3 (Auth & Teams):**
  - Run `T-AUTH-01` to `T-AUTH-05` (Argon2id, JWT, token family rotation, reuse revocation).
  - Verify team invite creation and acceptance (`T-TEAM-01` to `T-TEAM-05`).
- **Phase P4 (Shifts & Activity Feed):**
  - Verify shift CRUD, conflict detection, and cursor-based activity feed pagination (`T-SHIFT-01` to `T-SHIFT-08`).
- **Phase P5 (Mobile Foundation):**
  - Verify Expo Android build initialization, navigation skeleton, and `expo-secure-store` token persistence.
- **Phase P6 (Shift Swaps):**
  - Verify Manager approval/rejection requirement (`AR-21`, `T-SWAP-01` to `T-SWAP-06`).
  - Isolate provisional one-way baseline; keep two-way compatibility modular (`OQ-08`).
- **Phase P7 (Notifications & Settings):**
  - Verify quiet hours and urgent 2-hour shift bypass (`T-NOTIF-01` to `T-NOTIF-05`).
  - Verify device token registration and cleanup (`AR-59` to `AR-62`).
- **Phase P8 (Billing & Ledger):**
  - Run `T-PAY-01` to `T-PAY-09` (Flutterwave checkout, server verification, amount safeguards).
  - Run `T-LEDGER-01` to `T-LEDGER-06` (immutable triggers, balance replay).
  - Run `T-PRO-01` to `T-PRO-19` (integer proration calculations).
  - Run `T-GRACE-01` to `T-GRACE-05` (confirmed 3-day grace period enforcement).
- **Phase P9 (Mobile UI Integration):**
  - Verify mobile screens for calendar, swaps, billing, and settings.
- **Phase P10 (Load Testing):**
  - Execute k6 load tests (`AR-17`, Section 16); measure p95 latency and database connection pool wait times.
- **Phase P11 (Security Audit):**
  - Execute RBAC audit across all 35 endpoints (`authorization-audit` skill).
  - Verify Sentry error tracking and zero client secrets (`NFR-010`).
- **Phase P12 (Final Packaging):**
  - Verify full submission archive, evidence files, and README documentation.
