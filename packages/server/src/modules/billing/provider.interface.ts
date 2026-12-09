/**
 * Payment Provider Abstraction Interface (Flutterwave-only active provider)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 1.2, Section 9.10, AR-05, AR-57, NFR-011
 *
 * Flutterwave API v3 is the sole active provider. Paystack is discontinued.
 * Strictly enforces integer USD cents and zero-trust verification.
 */

export type PaymentProviderName = 'flutterwave';

export interface ProviderCustomer {
  email: string;
  name?: string;
  phonenumber?: string;
}

export interface ProviderPaymentLinkParams {
  txRef: string;
  amountCents: number;
  currency?: string;
  redirectUrl?: string;
  customer: ProviderCustomer;
  title?: string;
  description?: string;
  meta?: Record<string, unknown>;
  sessionDurationMinutes?: number;
  maxRetryAttempts?: number;
}

export interface ProviderPaymentLinkResult {
  link: string;
  provider: PaymentProviderName;
  providerReference: string;
}

export interface ProviderVerificationInput {
  expectedReference: string;
  expectedAmountCents: number;
  expectedCurrency?: string;
}

export type ProviderVerificationFailureCode =
  | 'TRANSACTION_NOT_SUCCESSFUL'
  | 'REFERENCE_MISMATCH'
  | 'CURRENCY_MISMATCH'
  | 'AMOUNT_MISMATCH_UNDERPAYMENT'
  | 'AMOUNT_MISMATCH_OVERPAYMENT'
  | 'PROVIDER_ERROR'
  | 'NO_TRANSACTION_FOUND';

export interface ProviderVerificationResult {
  valid: boolean;
  provider: PaymentProviderName;
  status: string;
  failureCode?: ProviderVerificationFailureCode;
  verifiedAmountCents: number;
  providerTransactionId: string;
  providerCurrency: string;
  providerReference: string;
  cardToken?: string;
  cardType?: string;
  cardLast4?: string;
  cardBrand?: string;
  paidAt?: string;
  rawResponse?: unknown;
}

export interface ProviderChargeTokenParams {
  token: string;
  email: string;
  amountCents: number;
  currency?: string;
  txRef: string;
  customerName?: string;
}

export interface ProviderChargeTokenResult {
  success: boolean;
  status: string;
  provider: PaymentProviderName;
  providerTransactionId?: string;
  providerReference: string;
  verifiedAmountCents: number;
  failureCode?: string;
  rawResponse?: unknown;
}

export interface IPaymentProvider {
  readonly providerName: PaymentProviderName;
  isTestMode(): boolean;
  createPaymentLink(params: ProviderPaymentLinkParams): Promise<ProviderPaymentLinkResult>;
  verifyTransaction(
    transactionId: string | number,
    expected?: ProviderVerificationInput
  ): Promise<ProviderVerificationResult>;
  verifyTransactionByReference(
    txRef: string,
    expected?: ProviderVerificationInput
  ): Promise<ProviderVerificationResult>;
  chargeToken(params: ProviderChargeTokenParams): Promise<ProviderChargeTokenResult>;
  disablePaymentLink?(linkUrl: string): Promise<{ success: boolean; alreadyDisabled: boolean }>;
  verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean;
}
