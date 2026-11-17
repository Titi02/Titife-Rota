/**
 * Authoritative Open Questions & UI Discrepancies
 *
 * These items represent unresolved product and architectural decisions in the Rota specification.
 * No default values are approved or assumed. Any runtime configuration must explicitly supply
 * these values via environment variables or runtime configuration.
 */

export interface OpenQuestionsConfig {
  /**
   * OQ-02: Payment Currency & Recurring Debits
   * Catalogue prices are stored as integer USD cents.
   * Flutterwave test mode tokenized charges (/v3/tokenized-charges) remain unverified.
   * Fallback is hosted checkout redirect.
   */
  readonly OQ_02_PAYMENT_CURRENCY_TOKENIZED_DEBITS: 'HOSTED_CHECKOUT_ONLY' | 'TOKENIZED_RECURRING_ENABLED';

  /**
   * OQ-03: Day 2 Billing Warning Quiet-Hours Bypass
   * Whether urgent Day 2 billing warnings bypass recipient quiet hours.
   */
  readonly OQ_03_QUIET_HOURS_DAY2_WARNING_BYPASS: boolean;

  /**
   * OQ-05: Subscription Grace Period Duration
   * Grace period duration upon payment failure before team restriction.
   * Task brief BR-01 specifies 3 days; PRD Section 21 line 3126 notes as [PROPOSED].
   */
  readonly OQ_05_SUBSCRIPTION_GRACE_PERIOD_DAYS: number;

  /**
   * OQ-06: Owner / Manager Seat Occupancy Counting
   * Whether Owner and Manager roles occupy billable subscription seats.
   */
  readonly OQ_06_OWNER_COUNTS_AS_SEAT: boolean;

  /**
   * OQ-07: Brand-New Team Pre-Payment Access State
   * Initial access state for newly created teams before first subscription payment.
   */
  readonly OQ_07_INITIAL_TEAM_ACCESS_STATE: 'RESTRICTED_TO_BILLING' | 'TRIAL_ACCESS';

  /**
   * OQ-08: Shift-Swap Exchange Model
   * Colleague takeover sequence vs two-way bilateral trade.
   * Manager approval/rejection is confirmed (AR-21).
   */
  readonly OQ_08_SWAP_EXCHANGE_MODEL: 'ONE_WAY_TAKEOVER' | 'TWO_WAY_TRADE';

  /**
   * DISCREPANCY-LANG-01: Settings Language Option
   * PRD 12.1 lists "language" in Settings navigation, but no i18n/localization
   * requirements or schemas exist for Task A.
   */
  readonly DISCREPANCY_LANG_01_I18N_ENABLED: boolean;
}
