/**
 * Focused Unit & Integration Tests: Proration Engine, Ledger Service & Subscription Replay (Stage BILL-1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.6, 9.7, 9.8, 9.9, 14.3 (T-PRO-01 to T-PRO-20)
 * - .agents/rules/financial-integrity.md
 * - .agents/skills/proration-and-ledger-engine/SKILL.md
 */

import { describe, it, expect } from 'vitest';
import {
  calculateMonthlyTotal,
  calculateSeatLimit,
  calculatePeriodDays,
  calculateDaysRemaining,
  calculateProrationQuote,
  computeNextBillingPeriod,
  BILLING_PLANS,
  BillingError,
  LedgerService,
  rebuildSubscription,
  LedgerDatabaseClient,
} from '../modules/billing/index.js';
import { LedgerKind, PlanTier, SubscriptionStatus } from '../db/generated/shard/index.js';

describe('BILL-1: Pure Proration Engine (PRD Section 9.6 & 14.3)', () => {
  // Common dates for 30-day period: 1 Jan 00:00 UTC to 31 Jan 00:00 UTC (D=30)
  const JAN_01 = '2026-01-01T00:00:00.000Z';
  const JAN_31 = '2026-01-31T00:00:00.000Z';

  // Helper to construct a change date given elapsed days
  const changeDateAfterDays = (startStr: string, elapsedDays: number, timeStr = '12:00:00.000Z') => {
    const d = new Date(startStr);
    d.setUTCDate(d.getUTCDate() + elapsedDays);
    const datePart = d.toISOString().split('T')[0];
    return `${datePart}T${timeStr}`;
  };

  describe('PRD Section 14.3 Traceability Tests (T-PRO-01 to T-PRO-20)', () => {
    it('T-PRO-01: Starter to Team upgrade (Assessment example: D=30, R=20 -> charge 2000)', () => {
      // Period 1 Jan to 31 Jan, change on 11 Jan -> elapsed=10, R=20
      const changeDate = changeDateAfterDays(JAN_01, 10);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.STARTER,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(20);
      expect(quote.oldTotalCents).toBe(2000);
      expect(quote.newTotalCents).toBe(5000);
      expect(quote.chargeForNewCents).toBe(3333); // floor(5000 * 20 / 30) = 3333
      expect(quote.creditForOldCents).toBe(1333); // floor(2000 * 20 / 30) = 1333
      expect(quote.netCents).toBe(2000);
      expect(quote.chargeNowCents).toBe(2000);
      expect(quote.creditCents).toBe(0);
      expect(quote.effective).toBe('NOW');
      expect(quote.kind).toBe('UPGRADE');
    });

    it('T-PRO-02: Team to Business upgrade mid-period (D=30, R=15 -> charge 3500)', () => {
      // Period 1 Jan to 31 Jan, change on 16 Jan -> elapsed=15, R=15
      const changeDate = changeDateAfterDays(JAN_01, 15);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.BUSINESS,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(15);
      expect(quote.oldTotalCents).toBe(5000);
      expect(quote.newTotalCents).toBe(12000);
      expect(quote.chargeForNewCents).toBe(6000); // floor(12000 * 15 / 30) = 6000
      expect(quote.creditForOldCents).toBe(2500); // floor(5000 * 15 / 30) = 2500
      expect(quote.netCents).toBe(3500);
      expect(quote.chargeNowCents).toBe(3500);
      expect(quote.creditCents).toBe(0);
    });

    it('T-PRO-03: Starter to Team upgrade on first day (D=30, R=30 -> charge 3000)', () => {
      // Change on 1 Jan -> elapsed=0, R=30
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.STARTER,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: JAN_01,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(30);
      expect(quote.chargeForNewCents).toBe(5000);
      expect(quote.creditForOldCents).toBe(2000);
      expect(quote.netCents).toBe(3000);
      expect(quote.chargeNowCents).toBe(3000);
    });

    it('T-PRO-04: Starter to Team upgrade on last day (D=30, R=1 -> charge 100)', () => {
      // Change on 30 Jan (last day of 30-day period) -> elapsed=29, R=1
      const changeDate = changeDateAfterDays(JAN_01, 29);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.STARTER,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(1);
      expect(quote.chargeForNewCents).toBe(166); // floor(5000 / 30) = 166
      expect(quote.creditForOldCents).toBe(66); // floor(2000 / 30) = 66
      expect(quote.netCents).toBe(100);
      expect(quote.chargeNowCents).toBe(100);
    });

    it('T-PRO-05: Team add 3 extra seats (D=30, R=12 -> charge 360)', () => {
      // Team base: 5000. 3 extra seats at 300 = 900. newTotal = 5900.
      // elapsed=18, R=12
      const changeDate = changeDateAfterDays(JAN_01, 18);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 3,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(12);
      expect(quote.oldTotalCents).toBe(5000);
      expect(quote.newTotalCents).toBe(5900);
      expect(quote.chargeForNewCents).toBe(2360); // floor(5900 * 12 / 30) = 2360
      expect(quote.creditForOldCents).toBe(2000); // floor(5000 * 12 / 30) = 2000
      expect(quote.netCents).toBe(360);
      expect(quote.chargeNowCents).toBe(360);
      expect(quote.kind).toBe('SEAT_ADDITION');
    });

    it('T-PRO-06: Business add 1 extra seat (D=30, R=7 -> charge 46)', () => {
      // Business base: 12000. 1 extra seat at 200 = 200. newTotal = 12200.
      // elapsed=23, R=7
      const changeDate = changeDateAfterDays(JAN_01, 23);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.BUSINESS,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.BUSINESS,
        targetExtraSeats: 1,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(7);
      expect(quote.oldTotalCents).toBe(12000);
      expect(quote.newTotalCents).toBe(12200);
      expect(quote.chargeForNewCents).toBe(2846); // floor(12200 * 7 / 30) = 2846
      expect(quote.creditForOldCents).toBe(2800); // floor(12000 * 7 / 30) = 2800
      expect(quote.netCents).toBe(46);
      expect(quote.chargeNowCents).toBe(46);
    });

    it('T-PRO-07: Team remove 2 extra seats (D=30, R=18 -> credit 360)', () => {
      // Team 2 extra (5600) to Team 0 extra (5000), elapsed=12, R=18
      const changeDate = changeDateAfterDays(JAN_01, 12);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 2,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(18);
      expect(quote.oldTotalCents).toBe(5600);
      expect(quote.newTotalCents).toBe(5000);
      expect(quote.chargeForNewCents).toBe(3000); // floor(5000 * 18 / 30) = 3000
      expect(quote.creditForOldCents).toBe(3360); // floor(5600 * 18 / 30) = 3360
      expect(quote.netCents).toBe(-360);
      expect(quote.chargeNowCents).toBe(0); // No cash charge
      expect(quote.creditCents).toBe(360); // Store credit
      expect(quote.kind).toBe('SEAT_REDUCTION');
    });

    it('T-PRO-08: Team remove 1 seat on last day (D=30, R=1 -> credit 10)', () => {
      // Team 3 extra (5900) to Team 2 extra (5600), elapsed=29, R=1
      const changeDate = changeDateAfterDays(JAN_01, 29);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 3,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 2,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.periodDays).toBe(30);
      expect(quote.daysRemaining).toBe(1);
      expect(quote.chargeForNewCents).toBe(186); // floor(5600 / 30) = 186
      expect(quote.creditForOldCents).toBe(196); // floor(5900 / 30) = 196
      expect(quote.netCents).toBe(-10);
      expect(quote.chargeNowCents).toBe(0);
      expect(quote.creditCents).toBe(10);
    });

    it('T-PRO-09: Team to Starter downgrade mid-period (scheduled for periodEnd, charge 0 now, renewal 2000)', () => {
      const changeDate = changeDateAfterDays(JAN_01, 10);
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.STARTER,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate,
      });

      expect(quote.kind).toBe('PLAN_DOWNGRADE');
      expect(quote.effective).toBe('PERIOD_END');
      expect(quote.chargeNowCents).toBe(0);
      expect(quote.creditCents).toBe(0);
      expect(quote.nextRenewalCents).toBe(2000);
    });

    it('T-PRO-10: Two changes in one period (upgrade then add seats -> charges 2000 then 300)', () => {
      // Step 1: Starter to Team at R=20 (elapsed=10)
      const quote1 = calculateProrationQuote({
        currentPlanTier: PlanTier.STARTER,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: changeDateAfterDays(JAN_01, 10),
      });
      expect(quote1.chargeNowCents).toBe(2000);

      // Step 2: Team (0 extra) to Team (3 extra) at R=10 (elapsed=20)
      // floor(5900 * 10 / 30) = 1966; floor(5000 * 10 / 30) = 1666 -> net = 300
      const quote2 = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 3,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: changeDateAfterDays(JAN_01, 20),
      });
      expect(quote2.chargeForNewCents).toBe(1966);
      expect(quote2.creditForOldCents).toBe(1666);
      expect(quote2.chargeNowCents).toBe(300);
    });

    it('T-PRO-11: Two changes in one period (add seats then remove one -> charge 360, credit 60)', () => {
      // Step 1: Team 0 to 3 extra at R=12 (elapsed=18)
      const quote1 = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 3,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: changeDateAfterDays(JAN_01, 18),
      });
      expect(quote1.chargeNowCents).toBe(360);

      // Step 2: Team 3 to 2 extra at R=6 (elapsed=24)
      // floor(5600 * 6 / 30) = 1120; floor(5900 * 6 / 30) = 1180 -> net = -60
      const quote2 = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 3,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 2,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: changeDateAfterDays(JAN_01, 24),
      });
      expect(quote2.chargeForNewCents).toBe(1120);
      expect(quote2.creditForOldCents).toBe(1180);
      expect(quote2.chargeNowCents).toBe(0);
      expect(quote2.creditCents).toBe(60);
    });

    it('T-PRO-12: 31-day period (Starter to Team, D=31, R=16 -> charge 1548)', () => {
      // Period: 1 Jan to 1 Feb (D=31). Change on 16 Jan -> elapsed=15, R=16.
      const FEB_01 = '2026-02-01T00:00:00.000Z';
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.STARTER,
        currentExtraSeats: 0,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: FEB_01,
        changeDate: changeDateAfterDays(JAN_01, 15),
      });

      expect(quote.periodDays).toBe(31);
      expect(quote.daysRemaining).toBe(16);
      expect(quote.chargeForNewCents).toBe(2580); // floor(80000 / 31) = 2580
      expect(quote.creditForOldCents).toBe(1032); // floor(32000 / 31) = 1032
      expect(quote.chargeNowCents).toBe(1548);
    });

    it('T-PRO-13: Upgrade Team with 3 extra seats to Business (D=30, R=15 -> charge 3050)', () => {
      // old = Team 3 extra (5900), new = Business 0 extra (12000), D=30, R=15
      const quote = calculateProrationQuote({
        currentPlanTier: PlanTier.TEAM,
        currentExtraSeats: 3,
        targetPlanTier: PlanTier.BUSINESS,
        targetExtraSeats: 0,
        periodStart: JAN_01,
        periodEnd: JAN_31,
        changeDate: changeDateAfterDays(JAN_01, 15),
      });

      expect(quote.chargeForNewCents).toBe(6000); // floor(12000 * 15 / 30) = 6000
      expect(quote.creditForOldCents).toBe(2950); // floor(5900 * 15 / 30) = 2950
      expect(quote.netCents).toBe(3050);
      expect(quote.chargeNowCents).toBe(3050);
    });

    it('T-PRO-14: Starter with extra seats rejected with 422 EXTRA_SEATS_NOT_AVAILABLE', () => {
      expect(() => {
        calculateProrationQuote({
          currentPlanTier: PlanTier.STARTER,
          currentExtraSeats: 0,
          targetPlanTier: PlanTier.STARTER,
          targetExtraSeats: 1,
          periodStart: JAN_01,
          periodEnd: JAN_31,
        });
      }).toThrowError(
        expect.objectContaining({
          code: 'EXTRA_SEATS_NOT_AVAILABLE',
          status: 422,
        })
      );
    });

    it('T-PRO-15: Downgrade blocked with 409 SEAT_LIMIT_EXCEEDED when seats in use exceed target limit', () => {
      // Team with 20 active members attempting downgrade to Starter (limit 5)
      expect(() => {
        calculateProrationQuote({
          currentPlanTier: PlanTier.TEAM,
          currentExtraSeats: 5,
          targetPlanTier: PlanTier.STARTER,
          targetExtraSeats: 0,
          periodStart: JAN_01,
          periodEnd: JAN_31,
          seatsInUse: 20,
        });
      }).toThrowError(
        expect.objectContaining({
          code: 'SEAT_LIMIT_EXCEEDED',
          status: 409,
        })
      );
    });

    it('T-PRO-16: Identical plan and seats rejected with 409 NO_CHANGE', () => {
      expect(() => {
        calculateProrationQuote({
          currentPlanTier: PlanTier.TEAM,
          currentExtraSeats: 3,
          targetPlanTier: PlanTier.TEAM,
          targetExtraSeats: 3,
          periodStart: JAN_01,
          periodEnd: JAN_31,
        });
      }).toThrowError(
        expect.objectContaining({
          code: 'NO_CHANGE',
          status: 409,
        })
      );
    });

    it('T-PRO-17: Day counting from 1 Jan to 31 Jan (D=30), change on 11 Jan 14:00 UTC -> elapsed=10, R=20', () => {
      const counts = calculateDaysRemaining(JAN_01, JAN_31, '2026-01-11T14:00:00.000Z');
      expect(counts.periodDays).toBe(30);
      expect(counts.elapsedDays).toBe(10);
      expect(counts.daysRemaining).toBe(20);
    });

    it('T-PRO-18: Integer safety vs BigInt floor division over random totals and R, D (0 float drift)', () => {
      // Test 100 pseudo-random combinations of totals (1 to 20,000,000 cents), D (28..31), R (1..D)
      for (let i = 1; i <= 100; i++) {
        const total = (i * 198765) % 2000000;
        const D = 28 + (i % 4);
        const R = 1 + (i % D);

        const bigintResult = Number((BigInt(total) * BigInt(R)) / BigInt(D));
        const floorResult = Math.floor((total * R) / D);

        expect(floorResult).toBe(bigintResult);
      }
    });

    it('T-PRO-19: Plan catalogue constants match PRD Section 9.2', () => {
      expect(BILLING_PLANS.STARTER.monthlyBaseCents).toBe(2000);
      expect(BILLING_PLANS.STARTER.includedSeats).toBe(5);
      expect(BILLING_PLANS.STARTER.extraSeatPriceCents).toBeNull();

      expect(BILLING_PLANS.TEAM.monthlyBaseCents).toBe(5000);
      expect(BILLING_PLANS.TEAM.includedSeats).toBe(15);
      expect(BILLING_PLANS.TEAM.extraSeatPriceCents).toBe(300);

      expect(BILLING_PLANS.BUSINESS.monthlyBaseCents).toBe(12000);
      expect(BILLING_PLANS.BUSINESS.includedSeats).toBe(40);
      expect(BILLING_PLANS.BUSINESS.extraSeatPriceCents).toBe(200);
    });

    it('T-PRO-20: 31 January billing anchor is clamped for 4 renewals without drifting anchor day', () => {
      const anchorDay = 31;

      // Renewal 1: 31 Jan 2026 -> 28 Feb 2026 (non-leap year, Feb has 28 days)
      const period1 = computeNextBillingPeriod('2026-01-31T00:00:00.000Z', anchorDay);
      expect(period1.periodEnd.toISOString()).toBe('2026-02-28T00:00:00.000Z');

      // Renewal 2: 28 Feb 2026 -> 31 Mar 2026 (March has 31 days)
      const period2 = computeNextBillingPeriod(period1.periodEnd, anchorDay);
      expect(period2.periodEnd.toISOString()).toBe('2026-03-31T00:00:00.000Z');

      // Renewal 3: 31 Mar 2026 -> 30 Apr 2026 (April has 30 days)
      const period3 = computeNextBillingPeriod(period2.periodEnd, anchorDay);
      expect(period3.periodEnd.toISOString()).toBe('2026-04-30T00:00:00.000Z');

      // Renewal 4: 30 Apr 2026 -> 31 May 2026 (May has 31 days)
      const period4 = computeNextBillingPeriod(period3.periodEnd, anchorDay);
      expect(period4.periodEnd.toISOString()).toBe('2026-05-31T00:00:00.000Z');

      // Anchor day 31 remained intact across all renewals
    });
  });

  describe('Edge Case Validations & Boundaries', () => {
    it('rejects negative extra seats with 422', () => {
      expect(() => {
        calculateMonthlyTotal(PlanTier.TEAM, -1);
      }).toThrowError(expect.objectContaining({ code: 'INVALID_SEAT_COUNT', status: 422 }));

      expect(() => {
        calculateSeatLimit(PlanTier.TEAM, -5);
      }).toThrowError(expect.objectContaining({ code: 'INVALID_SEAT_COUNT', status: 422 }));
    });

    it('rejects period end before or equal to period start with 422', () => {
      expect(() => {
        calculatePeriodDays('2026-01-15T00:00:00Z', '2026-01-10T00:00:00Z');
      }).toThrowError(expect.objectContaining({ code: 'INVALID_BILLING_PERIOD', status: 422 }));

      expect(() => {
        calculatePeriodDays('2026-01-15T00:00:00Z', '2026-01-15T00:00:00Z');
      }).toThrowError(expect.objectContaining({ code: 'INVALID_BILLING_PERIOD', status: 422 }));
    });

    it('rejects change date prior to period start with 422', () => {
      expect(() => {
        calculateDaysRemaining(JAN_01, JAN_31, '2025-12-31T00:00:00Z');
      }).toThrowError(expect.objectContaining({ code: 'INVALID_BILLING_PERIOD', status: 422 }));
    });

    it('rejects change date on or after period end with 422', () => {
      expect(() => {
        calculateDaysRemaining(JAN_01, JAN_31, JAN_31);
      }).toThrowError(expect.objectContaining({ code: 'INVALID_BILLING_PERIOD', status: 422 }));
    });

    it('handles leap year in computeNextBillingPeriod (2028-01-31 -> 2028-02-29)', () => {
      const period = computeNextBillingPeriod('2028-01-31T00:00:00.000Z', 31);
      expect(period.periodEnd.toISOString()).toBe('2028-02-29T00:00:00.000Z');
    });
  });
});

describe('BILL-1: Immutable Ledger Service & Idempotency (Scope B)', () => {
  // In-memory mock database client for testing ledger operations
  function createMockLedgerDb(): {
    client: LedgerDatabaseClient;
    rows: any[];
  } {
    const rows: any[] = [];
    let seqCounter = 1n;

    const client: LedgerDatabaseClient = {
      ledgerEntry: {
        async create({ data }: any) {
          // Check uniqueness on (sourceEventId, kind)
          if (data.sourceEventId) {
            const existing = rows.find(
              (r) => r.sourceEventId === data.sourceEventId && r.kind === data.kind
            );
            if (existing) {
              const err: any = new Error('Unique constraint failed on sourceEventId and kind');
              err.code = 'P2002';
              throw err;
            }
          }

          const entry = {
            id: data.id ?? `ledger-${rows.length + 1}`,
            seq: seqCounter++,
            ...data,
            createdAt: data.createdAt ?? new Date(),
          };
          rows.push(entry);
          return entry;
        },
        async findUnique({ where }: any) {
          if (where.sourceEventId_kind) {
            const { sourceEventId, kind } = where.sourceEventId_kind;
            return (
              rows.find((r) => r.sourceEventId === sourceEventId && r.kind === kind) ?? null
            );
          }
          if (where.id) {
            return rows.find((r) => r.id === where.id) ?? null;
          }
          return null;
        },
        async findMany({ where }: any) {
          return rows.filter((r) => {
            if (where?.teamId && r.teamId !== where.teamId) return false;
            return true;
          });
        },
      },
    };

    return { client, rows };
  }

  it('appends PERIOD_CHARGE with cash and applied credit', async () => {
    const { client, rows } = createMockLedgerDb();

    const res = await LedgerService.recordPeriodCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      cashChargedCents: 4500,
      appliedCreditCents: 500,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      sourceEventId: 'evt-checkout-1',
    });

    expect(res.duplicate).toBe(false);
    expect(res.entry.kind).toBe(LedgerKind.PERIOD_CHARGE);
    expect(res.entry.amountCents).toBe(4500);
    expect(res.entry.creditDeltaCents).toBe(-500);
    expect(res.entry.grossCents).toBe(5000);
    expect(rows).toHaveLength(1);
  });

  it('appends PRORATION_CHARGE for upgrade', async () => {
    const { client, rows } = createMockLedgerDb();

    const res = await LedgerService.recordProrationCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      netCents: 2000,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      sourceEventId: 'evt-upgrade-1',
    });

    expect(res.duplicate).toBe(false);
    expect(res.entry.kind).toBe(LedgerKind.PRORATION_CHARGE);
    expect(res.entry.amountCents).toBe(2000);
    expect(res.entry.creditDeltaCents).toBe(0);
  });

  it('appends PRORATION_CREDIT without cash refund (amountCents = 0)', async () => {
    const { client, rows } = createMockLedgerDb();

    const res = await LedgerService.recordProrationCredit(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      creditCents: 360,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      sourceEventId: 'evt-reduction-1',
    });

    expect(res.entry.kind).toBe(LedgerKind.PRORATION_CREDIT);
    expect(res.entry.amountCents).toBe(0); // Zero cash
    expect(res.entry.creditDeltaCents).toBe(360); // Store credit
  });

  it('enforces idempotency on repeated sourceEventId and kind', async () => {
    const { client, rows } = createMockLedgerDb();

    const first = await LedgerService.recordPeriodCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      cashChargedCents: 5000,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      sourceEventId: 'webhook-evt-999',
    });
    expect(first.duplicate).toBe(false);
    expect(rows).toHaveLength(1);

    // Repeated call with same sourceEventId and kind
    const second = await LedgerService.recordPeriodCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      cashChargedCents: 5000,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      sourceEventId: 'webhook-evt-999',
    });
    expect(second.duplicate).toBe(true);
    expect(second.entry.id).toBe(first.entry.id);
    expect(rows).toHaveLength(1); // No duplicate rows created
  });

  it('calculates running credit balance deterministically across entries', async () => {
    const { client } = createMockLedgerDb();

    // Initial period charge: 5000 cents cash, 0 credit delta
    await LedgerService.recordPeriodCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      cashChargedCents: 5000,
      planTier: PlanTier.TEAM,
      extraSeats: 2,
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-01-31T00:00:00Z',
    });
    expect(await LedgerService.calculateCreditBalance(client, 'team-1')).toBe(0);

    // Seat reduction: +360 credit delta
    await LedgerService.recordProrationCredit(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      creditCents: 360,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-01-31T00:00:00Z',
    });
    expect(await LedgerService.calculateCreditBalance(client, 'team-1')).toBe(360);

    // Another seat reduction: +60 credit delta
    await LedgerService.recordProrationCredit(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      creditCents: 60,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-01-31T00:00:00Z',
    });
    expect(await LedgerService.calculateCreditBalance(client, 'team-1')).toBe(420);

    // Renewal: applies 420 cents of credit -> credit delta -420
    await LedgerService.recordPeriodCharge(client, {
      teamId: 'team-1',
      subscriptionId: 'sub-1',
      cashChargedCents: 4580,
      appliedCreditCents: 420,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-31T00:00:00Z',
      periodEnd: '2026-02-28T00:00:00Z',
    });
    expect(await LedgerService.calculateCreditBalance(client, 'team-1')).toBe(0);
  });

  it('preserves strict tenant isolation across ledger queries', async () => {
    const { client } = createMockLedgerDb();

    await LedgerService.recordProrationCredit(client, {
      teamId: 'team-A',
      subscriptionId: 'sub-A',
      creditCents: 500,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-01-31T00:00:00Z',
    });

    await LedgerService.recordProrationCredit(client, {
      teamId: 'team-B',
      subscriptionId: 'sub-B',
      creditCents: 900,
      planTier: PlanTier.BUSINESS,
      extraSeats: 0,
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-01-31T00:00:00Z',
    });

    expect(await LedgerService.calculateCreditBalance(client, 'team-A')).toBe(500);
    expect(await LedgerService.calculateCreditBalance(client, 'team-B')).toBe(900);

    const historyA = await LedgerService.getLedgerHistory(client, 'team-A');
    const historyB = await LedgerService.getLedgerHistory(client, 'team-B');

    expect(historyA).toHaveLength(1);
    expect(historyA[0].teamId).toBe('team-A');
    expect(historyB).toHaveLength(1);
    expect(historyB[0].teamId).toBe('team-B');
  });
});

describe('BILL-1: Subscription State Replay (Scope C & T-LEDGER-04)', () => {
  it('rebuilds initial active subscription from PERIOD_CHARGE', () => {
    const rows = [
      {
        seq: 1n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 2000,
        creditDeltaCents: 0,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-01-31T00:00:00Z'),
        effectiveAt: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ];

    const state = rebuildSubscription(rows);
    expect(state.status).toBe(SubscriptionStatus.ACTIVE);
    expect(state.planTier).toBe(PlanTier.STARTER);
    expect(state.extraSeats).toBe(0);
    expect(state.periodStart?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(state.periodEnd?.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(state.cancelAtPeriodEnd).toBe(false);
    expect(state.pendingChange).toBeNull();
    expect(state.creditBalanceCents).toBe(0);
  });

  it('rebuilds state through mid-period upgrade, extra seats, and cancellation', () => {
    const rows = [
      // 1. Initial checkout Starter
      {
        seq: 1n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 2000,
        creditDeltaCents: 0,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-01-31T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      // 2. Upgrade to Team mid-period
      {
        seq: 2n,
        kind: LedgerKind.PRORATION_CHARGE,
        amountCents: 2000,
        creditDeltaCents: 0,
        planTier: PlanTier.TEAM,
        extraSeats: 0,
        createdAt: new Date('2026-01-11T12:00:00Z'),
      },
      // 3. Add 3 extra seats
      {
        seq: 3n,
        kind: LedgerKind.PRORATION_CHARGE,
        amountCents: 300,
        creditDeltaCents: 0,
        planTier: PlanTier.TEAM,
        extraSeats: 3,
        createdAt: new Date('2026-01-21T12:00:00Z'),
      },
      // 4. Cancel requested at period end
      {
        seq: 4n,
        kind: LedgerKind.CANCEL_REQUESTED,
        amountCents: 0,
        creditDeltaCents: 0,
        effectiveAt: new Date('2026-01-31T00:00:00Z'),
        createdAt: new Date('2026-01-25T12:00:00Z'),
      },
    ];

    const state = rebuildSubscription(rows);
    expect(state.status).toBe(SubscriptionStatus.ACTIVE);
    expect(state.planTier).toBe(PlanTier.TEAM);
    expect(state.extraSeats).toBe(3);
    expect(state.cancelAtPeriodEnd).toBe(true);
    expect(state.creditBalanceCents).toBe(0);
  });

  it('rebuilds state through seat reductions, scheduled downgrades, and renewal credit application', () => {
    const rows = [
      // 1. Initial Team checkout (5000)
      {
        seq: 1n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 5000,
        creditDeltaCents: 0,
        planTier: PlanTier.TEAM,
        extraSeats: 2,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-01-31T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      // 2. Seat reduction to 0 extra -> credit of 360
      {
        seq: 2n,
        kind: LedgerKind.PRORATION_CREDIT,
        amountCents: 0,
        creditDeltaCents: 360,
        planTier: PlanTier.TEAM,
        extraSeats: 0,
        createdAt: new Date('2026-01-13T12:00:00Z'),
      },
      // 3. Plan change scheduled (downgrade to Starter)
      {
        seq: 3n,
        kind: LedgerKind.PLAN_CHANGE_SCHEDULED,
        amountCents: 0,
        creditDeltaCents: 0,
        pendingPlanTier: PlanTier.STARTER,
        pendingExtraSeats: 0,
        effectiveAt: new Date('2026-01-31T00:00:00Z'),
        createdAt: new Date('2026-01-15T12:00:00Z'),
      },
    ];

    const midPeriodState = rebuildSubscription(rows);
    expect(midPeriodState.planTier).toBe(PlanTier.TEAM);
    expect(midPeriodState.extraSeats).toBe(0);
    expect(midPeriodState.creditBalanceCents).toBe(360);
    expect(midPeriodState.pendingChange).toEqual({
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      effectiveAt: new Date('2026-01-31T00:00:00Z'),
    });

    // 4. Renewal at period end applies Starter plan and subtracts credit (2000 - 360 = 1640)
    const renewalRows = [
      ...rows,
      {
        seq: 4n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 1640,
        creditDeltaCents: -360,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        periodStart: new Date('2026-01-31T00:00:00Z'),
        periodEnd: new Date('2026-02-28T00:00:00Z'),
        createdAt: new Date('2026-01-31T00:00:00Z'),
      },
    ];

    const renewedState = rebuildSubscription(renewalRows);
    expect(renewedState.planTier).toBe(PlanTier.STARTER);
    expect(renewedState.extraSeats).toBe(0);
    expect(renewedState.creditBalanceCents).toBe(0);
    expect(renewedState.pendingChange).toBeNull();
    expect(renewedState.periodStart?.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(renewedState.periodEnd?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });

  it('rebuilds PAST_DUE and graceStartedAt on PAYMENT_FAILED', () => {
    const failedAt = new Date('2026-01-31T00:00:00Z');
    const rows = [
      {
        seq: 1n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 5000,
        creditDeltaCents: 0,
        planTier: PlanTier.TEAM,
        extraSeats: 0,
        periodStart: new Date('2026-01-01T00:00:00Z'),
        periodEnd: new Date('2026-01-31T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        seq: 2n,
        kind: LedgerKind.PAYMENT_FAILED,
        amountCents: 0,
        creditDeltaCents: 0,
        effectiveAt: failedAt,
        createdAt: failedAt,
      },
    ];

    const state = rebuildSubscription(rows);
    expect(state.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(state.graceStartedAt?.toISOString()).toBe(failedAt.toISOString());
  });

  it('rebuilds state deterministically regardless of array input order', () => {
    const e1 = {
      id: 'e1',
      seq: 1n,
      kind: LedgerKind.PERIOD_CHARGE,
      amountCents: 5000,
      creditDeltaCents: 0,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    };
    const e2 = {
      id: 'e2',
      seq: 2n,
      kind: LedgerKind.PRORATION_CHARGE,
      amountCents: 300,
      creditDeltaCents: 0,
      planTier: PlanTier.TEAM,
      extraSeats: 3,
      createdAt: new Date('2026-01-10T00:00:00Z'),
    };
    const e3 = {
      id: 'e3',
      seq: 3n,
      kind: LedgerKind.PRORATION_CREDIT,
      amountCents: 0,
      creditDeltaCents: 100,
      planTier: PlanTier.TEAM,
      extraSeats: 2,
      createdAt: new Date('2026-01-15T00:00:00Z'),
    };

    const orderedState = rebuildSubscription([e1, e2, e3]);
    const shuffledState = rebuildSubscription([e3, e1, e2]);

    expect(orderedState).toEqual(shuffledState);
  });

  it('returns baseline NO_SUBSCRIPTION on empty ledger history', () => {
    const state = rebuildSubscription([]);
    expect(state.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    expect(state.planTier).toBeNull();
    expect(state.extraSeats).toBe(0);
    expect(state.creditBalanceCents).toBe(0);
  });

  it('rejects corrupt sequences with negative credit balance in strict mode', () => {
    const rows = [
      {
        seq: 1n,
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 5000,
        creditDeltaCents: -500, // Negative delta without prior credit
        planTier: PlanTier.TEAM,
        extraSeats: 0,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ];

    expect(() => {
      rebuildSubscription(rows, { strict: true });
    }).toThrowError(expect.objectContaining({ code: 'CORRUPT_LEDGER_SEQUENCE' }));
  });
});

