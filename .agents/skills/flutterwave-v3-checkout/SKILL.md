---
name: flutterwave-v3-checkout
description: >-
  Operational runbook for integrating, testing, and verifying Flutterwave API v3 payments.
  Use when implementing hosted checkout, handling webhooks, validating signatures,
  performing server-side transaction verification, and executing payment reconciliation sweepers.
---

# Flutterwave API v3 Checkout & Verification Skill

This skill provides step-by-step procedures for implementing and verifying the payment pipeline using official Flutterwave API v3 documentation.

**Official Sources:**
- Standard Checkout: `https://developer.flutterwave.com/docs/collecting-payments/standard`
- Transaction Verification: `https://developer.flutterwave.com/docs/collecting-payments/transaction-verification`
- Webhooks: `https://developer.flutterwave.com/docs/integration-guides/webhooks`
- Verify by Reference: `https://developer.flutterwave.com/reference/endpoints/transactions/#verify-transaction-by-reference`
- Tokenized Charges: `https://developer.flutterwave.com/docs/recurring-payments/tokenized-charges`

---

## 1. Initiating Hosted Checkout (`POST /v3/payments`)

### Procedure
1. Create `PaymentAttempt` in the database with status `PENDING`, purpose (`ACTIVATION`, `RENEWAL`, `CHANGE`), unique `providerReference` (`tx_ref`), and exact integer `amountCents`.
2. Format outgoing amount string using integer division and modulo:
   ```typescript
   const amountStr = `${Math.trunc(amountCents / 100)}.${String(amountCents % 100).padStart(2, '0')}`;
   ```
3. Send POST request to `https://api.flutterwave.com/v3/payments`:
   - Headers: `Authorization: Bearer ${FLW_SECRET_KEY}`
   - Body: `tx_ref`, `amount: amountStr`, `currency: targetCurrency`, `redirect_url`, `customer`, `customizations`.
4. Store `data.link` in `PaymentAttempt.checkoutUrl` and return to the client.

---

## 2. Inbound Webhook Processing (`POST /v1/webhooks/flutterwave`)

### Procedure
1. **Header Authentication:** Check `req.headers['verif-hash']` against `process.env.FLW_SECRET_HASH` using `crypto.timingSafeEqual`. Return `401` immediately if invalid.
2. **Composite Event Deduplication:**
   - Extract event name (`event`) and transaction ID (`data.id`).
   - Construct composite ID: `const providerEventId = `${event}:${data.id}`;`
   - Check or insert into `WebhookEvent` table under unique `(provider, providerEventId)`. If duplicate exists, return `200 OK` and halt.
3. **Queue Asynchronous Job:** Return `200 OK` immediately to Flutterwave and enqueue verification in BullMQ.

---

## 3. Server-Side Verification (`GET /v3/transactions/{id}/verify`)

### Procedure
1. Query Flutterwave API: `GET https://api.flutterwave.com/v3/transactions/{id}/verify`.
2. Evaluate the 4 mandatory invariants:
   - **Invariant 1:** `data.status === "successful"`
   - **Invariant 2:** `data.tx_ref === paymentAttempt.providerReference`
   - **Invariant 3:** `data.currency === paymentAttempt.currency`
   - **Invariant 4:** Parsed integer cents of `data.amount` equals `paymentAttempt.amountCents`.
3. Handle Mismatch States:
   - **Underpayment:** Mark `FAILED`, reason `AMOUNT_MISMATCH_UNDERPAYMENT`. Do not activate.
   - **Overpayment:** Mark `FAILED`, reason `AMOUNT_MISMATCH_OVERPAYMENT`. Flag for manual review. Do not activate.
4. If all invariants pass:
   - Within a database transaction, acquire row lock on `Subscription`.
   - Update `PaymentAttempt` to `SUCCESSFUL`.
   - Record positive entry in `BillingLedger`.
   - Update `Subscription` to `ACTIVE` and advance `currentPeriodEnd`.

---

## 4. Sweeper Reconciliation (`GET /v3/transactions/verify_by_reference`)

### Procedure
1. Scheduled BullMQ sweeper queries all `PaymentAttempt` rows in `PENDING` status older than 15 minutes.
2. Query Flutterwave: `GET https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref={tx_ref}`.
3. If successful, invoke verification logic. If transaction is abandoned or failed, update status accordingly.
