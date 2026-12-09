/**
 * Payment Provider Registry (Flutterwave-only active provider)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 1.2, Section 9.10
 *
 * Flutterwave is the sole active provider. Paystack is discontinued and inactive.
 * Registry remains as a narrow compatibility seam for Flutterwave resolution.
 */

import { IPaymentProvider, PaymentProviderName } from './provider.interface.js';
import { FlutterwaveProvider } from './flutterwave.provider.js';

export interface ProviderRegistryDependencies {
  flutterwaveProvider?: IPaymentProvider;
  defaultProviderName?: PaymentProviderName;
}

export class PaymentProviderRegistry {
  private readonly flutterwaveProvider: IPaymentProvider;

  constructor(deps?: ProviderRegistryDependencies) {
    this.flutterwaveProvider = deps?.flutterwaveProvider ?? new FlutterwaveProvider();
  }

  getActiveProviderName(): PaymentProviderName {
    return 'flutterwave';
  }

  getProvider(_providerName?: PaymentProviderName): IPaymentProvider {
    return this.flutterwaveProvider;
  }

  resolveProviderForAttempt(_attempt: {
    provider?: string | null;
    providerReference?: string | null;
  }): IPaymentProvider {
    return this.flutterwaveProvider;
  }
}

export const defaultProviderRegistry = new PaymentProviderRegistry();

export function getPaymentProvider(_providerName?: PaymentProviderName): IPaymentProvider {
  return defaultProviderRegistry.getProvider();
}

export function resolveProviderForAttempt(attempt: {
  provider?: string | null;
  providerReference?: string | null;
}): IPaymentProvider {
  return defaultProviderRegistry.resolveProviderForAttempt(attempt);
}
