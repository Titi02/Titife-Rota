import { parseUsdStringToCents } from '@rota/shared';
import { BillingError } from './billing.errors.js';

export interface FlutterwaveCustomer {
  email: string;
  name?: string;
  phonenumber?: string;
}

export interface FlutterwavePaymentParams {
  tx_ref: string;
  amountCents: number;
  currency?: string;
  redirect_url?: string;
  customer: FlutterwaveCustomer;
  meta?: Record<string, unknown>;
  title?: string;
  description?: string;
}

export interface FlutterwavePaymentResponse {
  link: string;
}

export interface FlutterwaveTransactionData {
  id: number | string;
  tx_ref: string;
  flw_ref?: string;
  amount: number | string;
  charged_amount?: number | string;
  currency: string;
  status: string;
  customer?: {
    id?: number | string;
    email?: string;
    name?: string;
  };
  card?: {
    first_6digits?: string;
    last_4digits?: string;
    issuer?: string;
    token?: string;
  };
}

export interface FlutterwaveVerificationResponse {
  status: string;
  message: string;
  data: FlutterwaveTransactionData;
}

export interface VerificationInvariantsInput {
  expectedReference: string;
  expectedAmountCents: number;
  expectedCurrency?: string;
}

export type VerificationFailureCode =
  | 'TRANSACTION_NOT_SUCCESSFUL'
  | 'REFERENCE_MISMATCH'
  | 'CURRENCY_MISMATCH'
  | 'AMOUNT_MISMATCH_UNDERPAYMENT'
  | 'AMOUNT_MISMATCH_OVERPAYMENT';

export interface VerificationResult {
  valid: boolean;
  failureCode?: VerificationFailureCode;
  verifiedAmountCents: number;
  providerTransactionId: string;
  providerCurrency: string;
  cardToken?: string;
}

/**
 * Interface allowing complete mocking in automated tests without real HTTP calls.
 */
export interface IFlutterwaveClient {
  createPaymentLink(params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse>;
  verifyTransaction(transactionId: string | number): Promise<FlutterwaveVerificationResponse>;
  verifyTransactionByReference(txRef: string): Promise<FlutterwaveVerificationResponse>;
}

/**
 * Evaluates the 4 mandatory Flutterwave verification invariants (PRD Section 9.10, AR-05, AR-51).
 * Floating-point arithmetic is strictly forbidden (NFR-011).
 */
export function evaluateVerificationInvariants(
  expected: VerificationInvariantsInput,
  data: FlutterwaveTransactionData
): VerificationResult {
  const providerTransactionId = String(data.id);
  const providerCurrency = (data.currency || 'USD').toUpperCase();
  const expectedCurrency = (expected.expectedCurrency || 'USD').toUpperCase();

  // Parse verified amount to integer cents
  let verifiedAmountCents: number;
  try {
    const rawAmount = String(data.amount);
    verifiedAmountCents = parseUsdStringToCents(rawAmount);
  } catch {
    return {
      valid: false,
      failureCode: 'AMOUNT_MISMATCH_UNDERPAYMENT',
      verifiedAmountCents: 0,
      providerTransactionId,
      providerCurrency,
    };
  }

  // Invariant 1: Transaction status must be "successful"
  if (data.status?.toLowerCase() !== 'successful') {
    return {
      valid: false,
      failureCode: 'TRANSACTION_NOT_SUCCESSFUL',
      verifiedAmountCents,
      providerTransactionId,
      providerCurrency,
    };
  }

  // Invariant 2: tx_ref must match stored expected provider reference exactly
  if (data.tx_ref !== expected.expectedReference) {
    return {
      valid: false,
      failureCode: 'REFERENCE_MISMATCH',
      verifiedAmountCents,
      providerTransactionId,
      providerCurrency,
    };
  }

  // Invariant 3: Currency must match stored expected currency
  if (providerCurrency !== expectedCurrency) {
    return {
      valid: false,
      failureCode: 'CURRENCY_MISMATCH',
      verifiedAmountCents,
      providerTransactionId,
      providerCurrency,
    };
  }

  // Invariant 4: Exact integer cents match
  if (verifiedAmountCents < expected.expectedAmountCents) {
    return {
      valid: false,
      failureCode: 'AMOUNT_MISMATCH_UNDERPAYMENT',
      verifiedAmountCents,
      providerTransactionId,
      providerCurrency,
    };
  }

  if (verifiedAmountCents > expected.expectedAmountCents) {
    return {
      valid: false,
      failureCode: 'AMOUNT_MISMATCH_OVERPAYMENT',
      verifiedAmountCents,
      providerTransactionId,
      providerCurrency,
    };
  }

  return {
    valid: true,
    verifiedAmountCents,
    providerTransactionId,
    providerCurrency,
    cardToken: data.card?.token,
  };
}

function classifyFetchError(err: any, operation: string): BillingError {
  const msg = err?.message || 'Unknown network error';
  const isTimeout =
    err?.name === 'AbortError' ||
    err?.code === 'ETIMEDOUT' ||
    err?.code === 'ECONNABORTED' ||
    msg.toLowerCase().includes('timeout') ||
    msg.toLowerCase().includes('aborted');

  if (isTimeout) {
    return new BillingError('PROVIDER_TIMEOUT', `Flutterwave ${operation} timed out: ${msg}`, 504);
  }

  return new BillingError('PROVIDER_NETWORK_ERROR', `Flutterwave ${operation} network failure: ${msg}`, 502);
}

function classifyHttpResponse(response: Response, errText: string, operation: string): BillingError {
  const lowerText = errText.toLowerCase();

  // Explicit documented transaction-not-found evidence required (never classify generic 404 alone)
  if (
    (response.status === 404 || response.status === 400) &&
    (lowerText.includes('no transaction found') ||
      lowerText.includes('no transaction was found') ||
      lowerText.includes('transaction not found'))
  ) {
    return new BillingError('NO_TRANSACTION_FOUND', 'No completed transaction found for reference with provider', 404);
  }

  if (response.status === 401 || response.status === 403) {
    return new BillingError('PROVIDER_AUTH_ERROR', `Flutterwave authentication failed (${response.status}): ${errText}`, 502);
  }

  if (response.status === 429) {
    return new BillingError('PROVIDER_RATE_LIMITED', `Flutterwave rate limit exceeded: ${errText}`, 429);
  }

  if (response.status >= 500) {
    return new BillingError('PROVIDER_SERVER_ERROR', `Flutterwave server error (${response.status}): ${errText}`, 502);
  }

  return new BillingError('PROVIDER_ERROR', `Flutterwave ${operation} failed (${response.status}): ${errText}`, 502);
}

/**
 * Production HTTP client for Flutterwave API v3.
 */
export class FlutterwaveClient implements IFlutterwaveClient {
  private readonly secretKey: string;
  private readonly baseUrl: string;

  constructor(options?: { secretKey?: string; baseUrl?: string }) {
    this.secretKey = options?.secretKey || process.env.FLW_SECRET_KEY || '';
    this.baseUrl = (options?.baseUrl || process.env.FLW_BASE_URL || 'https://api.flutterwave.com/v3').replace(/\/+$/, '');
  }

  private ensureTestSecretKey(): void {
    if (!this.secretKey || this.secretKey.trim() === '') {
      throw new BillingError('PROVIDER_CONFIG_ERROR', 'Flutterwave secret key is not configured', 502);
    }
    if (!this.secretKey.trim().startsWith('FLWSECK_TEST-')) {
      throw new BillingError(
        'LIVE_CREDENTIALS_REJECTED',
        'Flutterwave live credentials are strictly prohibited in Rota. Only test keys starting with FLWSECK_TEST- are permitted.',
        500
      );
    }
  }

  async createPaymentLink(params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse> {
    this.ensureTestSecretKey();

    const { amountCents, tx_ref, currency = 'USD', redirect_url = 'rota://billing/return', customer, meta, title, description } = params;

    // Convert integer cents to major currency string without floats
    const amountStr = `${Math.trunc(amountCents / 100)}.${String(amountCents % 100).padStart(2, '0')}`;

    const payload = {
      tx_ref,
      amount: amountStr,
      currency,
      redirect_url,
      customer,
      customizations: {
        title: title || 'Rota Subscription',
        description: description || 'Staff scheduling subscription',
      },
      meta: meta || {},
    };

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
    } catch (err: any) {
      throw classifyFetchError(err, 'checkout creation');
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpResponse(response, errText, 'checkout creation');
    }

    let json: any;
    try {
      json = await response.json();
    } catch (err: any) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', `Failed to parse checkout response JSON: ${err?.message}`, 502);
    }

    if (json.status !== 'success' || !json.data?.link) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', json.message || 'Failed to obtain checkout link from Flutterwave', 502);
    }

    return { link: json.data.link };
  }

  async verifyTransaction(transactionId: string | number): Promise<FlutterwaveVerificationResponse> {
    this.ensureTestSecretKey();

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/transactions/${transactionId}/verify`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
      });
    } catch (err: any) {
      throw classifyFetchError(err, 'transaction verification');
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpResponse(response, errText, 'transaction verification');
    }

    let json: any;
    try {
      json = await response.json();
    } catch (err: any) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', `Failed to parse verification response JSON: ${err?.message}`, 502);
    }

    if (!json || typeof json !== 'object' || !json.data || json.data.id === undefined || !json.data.status) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', 'Flutterwave verification response missing required transaction data', 502);
    }

    return json as FlutterwaveVerificationResponse;
  }

  async verifyTransactionByReference(txRef: string): Promise<FlutterwaveVerificationResponse> {
    this.ensureTestSecretKey();

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
      });
    } catch (err: any) {
      throw classifyFetchError(err, 'verification by reference');
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpResponse(response, errText, 'verification by reference');
    }

    let json: any;
    try {
      json = await response.json();
    } catch (err: any) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', `Failed to parse verification response JSON: ${err?.message}`, 502);
    }

    if (!json || typeof json !== 'object' || !json.data || json.data.id === undefined || !json.data.status) {
      throw new BillingError('MALFORMED_PROVIDER_PAYLOAD', 'Flutterwave verification response missing required transaction data', 502);
    }

    return json as FlutterwaveVerificationResponse;
  }
}

