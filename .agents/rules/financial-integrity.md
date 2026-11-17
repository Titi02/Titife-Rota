# Financial Integrity Rules

**Authority:** PRD Sections 1.2, 5.7, 6.5, 6.6, 7.3, 8.4, 9.7, 9.8, 9.9, 9.10, 11.3  
**Scope:** Applies to all currency handling, billing logic, payment webhooks, subscription lifecycle, and ledger code.

---

## 1. Integer-Only Monetary Arithmetic (`NFR-011`, `AR-57`)

- **Domain Representation:** All plan prices, extra seat charges, proration quotes, payments, and ledger balances must be stored and calculated as **integer USD cents** (`amountCents`).
- **Prohibition on Floats:** IEEE-754 floating-point numbers (`number` with decimals) must never be used in monetary calculations, quote generation, or database models.
- **Conversion Formatting Rules:**
  - *Cents to Provider Decimal String (Outgoing):*
    ```typescript
    const amountStr = `${Math.trunc(amountCents / 100)}.${String(amountCents % 100).padStart(2, '0')}`;
    ```
  - *Provider Decimal String to Cents (Incoming):*
    ```typescript
    const [whole, fraction = '00'] = String(rawAmount).split('.');
    const parsedCents = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
    if (!Number.isSafeInteger(parsedCents) || isNaN(parsedCents)) {
      throw new Error('INVALID_AMOUNT_FORMAT');
    }
    ```

---

## 2. Flutterwave API v3 Payment Verification (`FR-089`, `FR-090`, `Section 9.10`)

- **Zero-Trust Enforcement:** Neither client browser redirect nor raw webhook payload authorizes subscription activation or period extension.
- **Mandatory Server Verification:** Every payment must be confirmed via server-to-server call:
  `GET https://api.flutterwave.com/v3/transactions/{id}/verify`
- **Mandatory Verification Invariants:**
  1. Transaction `data.status` === `"successful"`.
  2. Transaction `data.tx_ref` === `PaymentAttempt.providerReference`.
  3. Transaction `data.currency` matches expected currency (unresolved test currency under `OQ-02`; catalogue remains USD).
  4. Parsed integer amount matches `PaymentAttempt.amountCents` exactly.
- **Amount Mismatch Safeguards (`T-PAY-07`):**
  - **Underpayment:** Reject activation; record failed verification `AMOUNT_MISMATCH_UNDERPAYMENT`.
  - **Overpayment:** **Reject activation**; record status `AMOUNT_MISMATCH_OVERPAYMENT` and flag for manual administrator review. Excess money must never be silently absorbed.

---

## 3. Deduplication vs. Transaction Idempotency

- **Webhook Deduplication Layer:**
  - To prevent collapsing distinct webhook events on the same transaction ID (e.g. `charge.completed` vs `transfer.completed`), the event deduplication key in `WebhookEvent` must be composite:
    `providerEventId = "${event}:${data.id}"` (or webhook UUID if provided by header).
  - Enforced by unique constraint `(provider, providerEventId)` on table `WebhookEvent`.
- **Transaction Idempotency Layer:**
  - Keyed on `PaymentAttempt.providerReference` (`tx_ref`).
  - State transitions acquire row locks (`SELECT ... FOR UPDATE`) to prevent concurrent race conditions.

---

## 4. Immutable Billing Ledger (`AR-54`, `NFR-013`)

- **Append-Only Invariant:** Every financial change (charge, credit, proration, payment, failure) writes an immutable row to `BillingLedger`.
- **Database Enforcement:** PostgreSQL database trigger must unconditionally block `UPDATE`, `DELETE`, and `TRUNCATE` operations on `BillingLedger` (`T-LEDGER-01` to `T-LEDGER-03`).
- **Balance Reconstruction:** The active subscription state and team balance must be completely verifiable and rebuildable by replaying the chronological ledger stream.

---

## 5. Subscription Grace Period (`BR-01`, `FR-100`)

- **Duration:** The subscription grace period is confirmed as **3 days** from initial payment failure before team features are restricted (`BR-01`, `FR-100`).
- **Reminders:** Send daily payment failure notices to the Team Owner during grace (Days 0, 1, 2, 3), respecting quiet hours unless explicit bypass is permitted (`OQ-03`).
