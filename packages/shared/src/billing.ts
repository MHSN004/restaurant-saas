import { z } from 'zod';

const uuid = z.string().uuid();

// ───────────── Payment settings (per restaurant) ─────────────

export const paymentSettingsSchema = z
  .object({
    digitalPaymentsEnabled: z.boolean(),
    paymentAccountTitle: z.string().trim().max(80).nullable(),
    paymentAccountNumber: z.string().trim().max(60).nullable(),
    paymentQrUrl: z.string().trim().url('Enter a full image URL').max(500).nullable(),
    paymentInstructions: z.string().trim().max(300).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type PaymentSettingsInput = z.infer<typeof paymentSettingsSchema>;

// ───────────── Paying a bill ─────────────

export const PAYMENT_METHODS = ['CASH', 'DIGITAL'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const couponCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6,12}$/, 'Enter the code exactly as shown');

export const requestPaymentSchema = z
  .object({
    method: z.enum(PAYMENT_METHODS),
    idempotencyKey: uuid,
    /** Transaction ID from the wallet / bank app. Required for digital payments. */
    reference: z.string().trim().min(4, 'Enter the transaction ID').max(100).optional(),
    couponCode: couponCodeSchema.optional(),
  })
  .refine((v) => v.method === 'CASH' || !!v.reference, {
    message: 'Enter the transaction ID from your payment app',
    path: ['reference'],
  });
export type RequestPaymentInput = z.infer<typeof requestPaymentSchema>;

export const rejectPaymentSchema = z.object({
  reason: z.string().trim().min(2).max(200),
});

export const settleCashSchema = z.object({
  idempotencyKey: uuid,
});

// ───────────── Loyalty offers ─────────────

export const DISCOUNT_TYPES = ['PERCENT', 'FLAT'] as const;

export const offerSchema = z
  .object({
    title: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).nullish(),
    discountType: z.enum(DISCOUNT_TYPES),
    /** PERCENT: 1–90. FLAT: paisa. */
    discountValue: z.number().int().positive(),
    validDays: z.number().int().min(1).max(365).default(30),
    isActive: z.boolean().default(true),
  })
  .refine((o) => o.discountType !== 'PERCENT' || o.discountValue <= 90, {
    message: 'Percentage discount can be at most 90%',
    path: ['discountValue'],
  })
  .refine((o) => o.discountType !== 'FLAT' || o.discountValue <= 10_000_000, {
    message: 'Discount is too large',
    path: ['discountValue'],
  });
export type OfferInput = z.infer<typeof offerSchema>;

export const updateOfferSchema = z
  .object({
    title: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).nullable(),
    validDays: z.number().int().min(1).max(365),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

export const broadcastSchema = z.object({
  title: z.string().trim().min(2).max(60),
  body: z.string().trim().min(2).max(160),
});

/** Discount for a subtotal, never more than the subtotal. */
export function computeDiscount(subtotal: number, type: 'PERCENT' | 'FLAT', value: number): number {
  const raw = type === 'PERCENT' ? Math.round((subtotal * value) / 100) : value;
  return Math.max(0, Math.min(subtotal, raw));
}

// ───────────── Reviews ─────────────

const rating = z.number().int().min(1, 'Rate from 1 to 5').max(5, 'Rate from 1 to 5');

export const reviewSchema = z.object({
  foodRating: rating,
  serviceRating: rating,
  comment: z.string().trim().max(500).optional(),
});
export type ReviewInput = z.infer<typeof reviewSchema>;

// ───────────── DTOs ─────────────

export interface PaymentDto {
  id: string;
  method: PaymentMethod;
  provider: string;
  amount: number;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'REFUNDED';
  reference: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

export interface PaymentInfoDto {
  digitalPaymentsEnabled: boolean;
  paymentAccountTitle: string | null;
  paymentAccountNumber: string | null;
  paymentQrUrl: string | null;
  paymentInstructions: string | null;
}

export interface IssuedOfferDto {
  code: string;
  title: string;
  description: string | null;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  expiresAt: string;
  status: 'VALID' | 'REDEEMED' | 'EXPIRED';
}

export interface PublicOfferDto extends IssuedOfferDto {
  restaurant: { name: string; slug: string; logoUrl: string | null; primaryColor: string; accentColor: string };
  pushAvailable: boolean;
  vapidPublicKey: string | null;
}

export interface PendingPaymentDto extends PaymentDto {
  tableId: string;
  tableLabel: string;
  sessionId: string;
  billTotal: number;
}

export interface ReviewDto {
  id: string;
  foodRating: number;
  serviceRating: number;
  comment: string | null;
  createdAt: string;
  tableLabel: string;
  billTotal: number;
}

export interface ReviewSummaryDto {
  count: number;
  avgFood: number | null;
  avgService: number | null;
  lowCount: number;
  reviews: ReviewDto[];
}
