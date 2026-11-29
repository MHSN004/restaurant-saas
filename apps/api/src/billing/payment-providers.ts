import { BadRequestException, Injectable } from '@nestjs/common';
import type { PaymentMethod } from '@rs/shared';

export interface PaymentRequestContext {
  amount: number; // paisa
  reference?: string;
  restaurant: { digitalPaymentsEnabled: boolean };
}

export interface PaymentProvider {
  /** Stored on the payment row, e.g. "cash", "manual_qr", later "jazzcash". */
  readonly code: string;
  readonly method: PaymentMethod;
  /** Validate and normalise a guest's payment request. Throw to refuse. */
  prepare(ctx: PaymentRequestContext): { reference: string | null };
}

/** Cash: the waiter collects money at the table and confirms. */
export class CashProvider implements PaymentProvider {
  readonly code = 'cash';
  readonly method = 'CASH' as const;
  prepare(): { reference: string | null } {
    return { reference: null };
  }
}

/**
 * Manual QR: guest pays to the restaurant's own Raast / JazzCash / Easypaisa QR or account,
 * then enters the transaction ID; staff check it in their app and confirm.
 * A real gateway (JazzCash, Safepay, PayFast…) implements the same interface and adds a webhook.
 */
export class ManualQrProvider implements PaymentProvider {
  readonly code = 'manual_qr';
  readonly method = 'DIGITAL' as const;
  prepare(ctx: PaymentRequestContext): { reference: string | null } {
    if (!ctx.restaurant.digitalPaymentsEnabled) {
      throw new BadRequestException({
        code: 'DIGITAL_DISABLED',
        message: 'This restaurant does not accept digital payments yet. Please pay cash.',
      });
    }
    const ref = ctx.reference?.trim();
    if (!ref) {
      throw new BadRequestException({ code: 'REFERENCE_REQUIRED', message: 'Enter the transaction ID from your payment app.' });
    }
    return { reference: ref.toUpperCase() };
  }
}

@Injectable()
export class PaymentProviderRegistry {
  private readonly byMethod: Record<PaymentMethod, PaymentProvider> = {
    CASH: new CashProvider(),
    DIGITAL: new ManualQrProvider(),
  };

  forMethod(method: PaymentMethod): PaymentProvider {
    return this.byMethod[method];
  }
}
