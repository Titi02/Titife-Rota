---
name: proration-and-ledger-engine
description: >-
  Operational runbook for the integer-cents proration calculation and double-entry ledger replay engine.
  Use when calculating subscription upgrade/downgrade quotes, handling seat modifications,
  testing month-end billing anchors, and replaying immutable ledger balances.
---

# Proration and Ledger Engine Skill

This skill provides step-by-step procedures for calculating exact integer-cents proration quotes and managing immutable ledger entries without floating-point math.

---

## 1. Pure Integer Proration Calculation (`Section 9.7`)

### Core Algorithm Rules
1. **Integer Cents Only:** All inputs and outputs must be integer cents (`amountCents`).
2. **Floor Rounding:** Each component of the calculation is floored independently (`Math.floor`), matching the assessment's worked example.
3. **Proration Formula:**
   - Remaining seconds in billing period: `secondsRemaining = periodEnd - now`.
   - Total seconds in billing period: `totalSeconds = periodEnd - periodStart`.
   - Unused credit on old plan/seats:
     `creditCents = Math.floor((oldRateCents * secondsRemaining) / totalSeconds)`
   - Cost of new plan/seats for remaining period:
     `debitCents = Math.floor((newRateCents * secondsRemaining) / totalSeconds)`
   - Net amount due: `netCents = debitCents - creditCents`.
4. **Result States:**
   - If `netCents > 0`: Status `PAYMENT_REQUIRED` (returns checkout quote).
   - If `netCents <= 0`: Status `APPLIED` immediately (remaining credit credited to ledger).

---

## 2. Calendar & Anchor Boundary Testing (`T-PRO-01` to `T-PRO-19`)

Test suites must verify the proration algorithm across these critical date boundaries:
- **Anchor Days 28, 29, 30, 31:** In months with fewer days (e.g., February), billing anchor clamps to the final day of the month without skipping cycles.
- **Immediate vs. Scheduled Downgrades:** Seat reductions take effect at the end of the current billing cycle if immediate credit is disallowed.
- **Quote Expiration:** Quotes must have a 15-minute expiration (`QUOTE_EXPIRED` return 409).

---

## 3. Immutable Ledger Posting (`AR-54`, `NFR-013`)

### Ledger Write Invariants
1. Ledger entries must specify: `id`, `teamId`, `subscriptionId`, `type`, `amountCents`, `balanceAfterCents`, `referenceId`, `createdAt`.
2. `amountCents` is signed: positive for debits/charges, negative for credits/payments.
3. `balanceAfterCents` must equal `previousBalanceAfterCents + amountCents`.

---

## 4. Ledger Balance Replay Procedure (`T-LEDGER-04` to `T-LEDGER-06`)

To verify state reconstruction from the immutable audit trail:
1. Query all ledger entries for a team ordered by `createdAt ASC`:
   ```typescript
   const entries = await prisma.billingLedger.findMany({
     where: { teamId },
     orderBy: { createdAt: 'asc' },
   });
   ```
2. Replay the sequence, calculating running sum `reconstructedBalance = entries.reduce((sum, e) => sum + e.amountCents, 0)`.
3. Assert that `reconstructedBalance` matches `subscription.creditBalanceCents`.
4. If any discrepancy is detected, raise a critical audit alert and freeze automated billing.
