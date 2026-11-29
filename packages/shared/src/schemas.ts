import { z } from 'zod';
import { STAFF_ROLES } from './roles';

export const PLANS = ['STARTER', 'GROWTH', 'PRO'] as const;
export type Plan = (typeof PLANS)[number];

export const RESTAURANT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type RestaurantStatus = (typeof RESTAURANT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_PAYMENT_METHODS = ['BANK_TRANSFER', 'JAZZCASH', 'EASYPAISA', 'RAAST', 'CASH'] as const;

const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long');
const personName = z.string().trim().min(2, 'Name is too short').max(80);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0F766E');

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});

export const createRestaurantSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(50)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens'),
  plan: z.enum(PLANS).default('STARTER'),
  trialDays: z.number().int().min(0).max(90).default(14),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  owner: z.object({
    name: personName,
    email,
    password,
  }),
});
export type CreateRestaurantInput = z.infer<typeof createRestaurantSchema>;

export const updateRestaurantStatusSchema = z.object({
  status: z.enum(RESTAURANT_STATUSES),
  reason: z.string().trim().max(300).optional(),
});

export const updateBrandingSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    logoUrl: z.string().trim().url().max(500).nullable(),
    primaryColor: hexColor,
    accentColor: hexColor,
    phone: z.string().trim().max(30).nullable(),
    address: z.string().trim().max(200).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateBrandingInput = z.infer<typeof updateBrandingSchema>;

export const createStaffSchema = z.object({
  name: personName,
  email,
  password,
  role: z.enum(STAFF_ROLES),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    name: personName,
    role: z.enum(STAFF_ROLES),
    isActive: z.boolean(),
    password,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const submitSubscriptionPaymentSchema = z.object({
  plan: z.enum(PLANS),
  months: z.number().int().min(1).max(24),
  /** Amount in whole rupees as entered by the owner. Stored as paisa. */
  amountRupees: z.number().int().min(1).max(10_000_000),
  method: z.enum(SUBSCRIPTION_PAYMENT_METHODS),
  reference: z.string().trim().min(3, 'Enter the transaction ID / reference').max(100),
});
export type SubmitSubscriptionPaymentInput = z.infer<typeof submitSubscriptionPaymentSchema>;

export const reviewSubscriptionPaymentSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(300).optional(),
});
export type ReviewSubscriptionPaymentInput = z.infer<typeof reviewSubscriptionPaymentSchema>;
