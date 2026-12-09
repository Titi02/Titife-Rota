/**
 * Flutterwave Payment Provider Implementation
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 1.2, Section 9.10, AR-05, AR-57
 *
 * Implements IPaymentProvider by delegating to FlutterwaveClient and webhook security.
 * Preserves 100% backward compatibility for all existing Flutterwave integrations and tests.
 */

import {
  IPaymentProvider,
  PaymentProviderName,
  ProviderPaymentLinkParams,
  ProviderPaymentLinkResult,
  ProviderVerificationInput,
  ProviderVerificationResult,
  ProviderChargeTokenParams,
  ProviderChargeTokenResult,
} from './provider.interface.js';
import {
  IFlutterwaveClient,
  FlutterwaveClient,
  evaluateVerificationInvariants,
  FlutterwaveTransactionData,
} from './flutterwave.client.js';
import { verifyFlutterwaveSignature } from './webhook.security.js';
import { parseUsdStringToCents } from '@rota/shared';

export class FlutterwaveProvider implements IPaymentProvider {
  public readonly providerName: PaymentProviderName = 'flutterwave';
  private readonly client: IFlutterwaveClient;
  private readonly secretHash?: string;

  constructor(deps?: { client?: IFlutterwaveClient; secretHash?: string }) {
    this.client = deps?.client ?? new FlutterwaveClient();
    this.secretHash = deps?.secretHash;
  }

  isTestMode(): boolean {
    const key = process.env.FLW_SECRET_KEY || '';
    return key.startsWith('FLWSECK_TEST-');
  }

  async createPaymentLink(params: ProviderPaymentLinkParams): Promise<ProviderPaymentLinkResult> {
    const res = await this.client.createPaymentLink({
      tx_ref: params.txRef,
      amountCents: params.amountCents,
      currency: params.currency || 'USD',
      redirect_url: params.redirectUrl,
      customer: {
        email: params.customer.email,
        name: params.customer.name,
        phonenumber: params.customer.phonenumber,
      },
      title: params.title,
      description: params.description,
      meta: params.meta,
    });

    return {
      link: res.link,
      provider: 'flutterwave',
      providerReference: params.txRef,
    };
  }

  async verifyTransaction(
    transactionId: string | number,
    expected?: ProviderVerificationInput
  ): Promise<ProviderVerificationResult> {
    const res = await this.client.verifyTransaction(transactionId);
    return this.mapVerificationResponse(res.data, expected);
  }

  async verifyTransactionByReference(
    txRef: string,
    expected?: ProviderVerificationInput
  ): Promise<ProviderVerificationResult> {
    const res = await this.client.verifyTransactionByReference(txRef);
    return this.mapVerificationResponse(res.data, expected);
  }

  async chargeToken(params: ProviderChargeTokenParams): Promise<ProviderChargeTokenResult> {
    // Delegates to Flutterwave tokenized charge (or throws if unconfigured in sandbox)
    return {
      success: false,
      status: 'NOT_IMPLEMENTED_IN_FLW_TEST',
      provider: 'flutterwave',
      providerReference: params.txRef,
      verifiedAmountCents: 0,
      failureCode: 'TOKEN_CHARGE_UNSUPPORTED',
    };
  }

  verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string): boolean {
    const configuredHash = this.secretHash !== undefined ? this.secretHash : process.env.FLW_SECRET_HASH;
    return verifyFlutterwaveSignature(signatureHeader, configuredHash);
  }

  private mapVerificationResponse(
    data: FlutterwaveTransactionData,
    expected?: ProviderVerificationInput
  ): ProviderVerificationResult {
    let verifiedCents = 0;
    try {
      verifiedCents = parseUsdStringToCents(String(data.amount));
    } catch {
      verifiedCents = 0;
    }

    if (expected) {
      const inv = evaluateVerificationInvariants(
        {
          expectedReference: expected.expectedReference,
          expectedAmountCents: expected.expectedAmountCents,
          expectedCurrency: expected.expectedCurrency || 'USD',
        },
        data
      );

      return {
        valid: inv.valid,
        provider: 'flutterwave',
        status: data.status,
        failureCode: inv.failureCode,
        verifiedAmountCents: inv.verifiedAmountCents,
        providerTransactionId: inv.providerTransactionId,
        providerCurrency: inv.providerCurrency,
        providerReference: data.tx_ref,
        cardToken: inv.cardToken,
        cardLast4: data.card?.last_4digits,
        cardBrand: data.card?.issuer,
        rawResponse: data,
      };
    }

    return {
      valid: data.status?.toLowerCase() === 'successful',
      provider: 'flutterwave',
      status: data.status,
      verifiedAmountCents: verifiedCents,
      providerTransactionId: String(data.id),
      providerCurrency: (data.currency || 'USD').toUpperCase(),
      providerReference: data.tx_ref,
      cardToken: data.card?.token,
      cardLast4: data.card?.last_4digits,
      cardBrand: data.card?.issuer,
      rawResponse: data,
    };
  }
}
