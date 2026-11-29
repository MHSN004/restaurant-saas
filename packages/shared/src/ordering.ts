import { z } from 'zod';

const uuid = z.string().uuid();
const money = z.number().int('Use whole paisa').min(0).max(100_000_000); // paisa

// ───────────── Menu ─────────────

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(60),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  isActive: z.boolean().default(true),
});
export type CategoryInput = z.infer<typeof categorySchema>;
// Explicit (no defaults): `.partial()` on defaulted fields would silently reset them on every PATCH.
export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(60),
    sortOrder: z.number().int().min(0).max(10_000),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const modifierGroupInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    minSelect: z.number().int().min(0).max(20).default(0),
    maxSelect: z.number().int().min(1).max(20).default(1),
    modifiers: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(60),
          priceDelta: money.default(0),
          isAvailable: z.boolean().default(true),
        }),
      )
      .min(1, 'Add at least one option')
      .max(30),
  })
  .refine((g) => g.minSelect <= g.maxSelect, { message: 'Minimum cannot be more than maximum', path: ['minSelect'] })
  .refine((g) => g.minSelect <= g.modifiers.length, { message: 'Not enough options for the minimum', path: ['minSelect'] });
export type ModifierGroupInput = z.infer<typeof modifierGroupInputSchema>;

export const menuItemSchema = z.object({
  categoryId: uuid,
  name: z.string().trim().min(1, 'Name is required').max(80),
  description: z.string().trim().max(400).nullish(),
  price: money,
  imageUrl: z.string().trim().url('Enter a full image URL').max(500).nullish(),
  isFeatured: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  modifierGroups: z.array(modifierGroupInputSchema).max(10).default([]),
});
export type MenuItemInput = z.infer<typeof menuItemSchema>;

export const updateMenuItemSchema = z
  .object({
    categoryId: uuid,
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(400).nullable(),
    price: money,
    imageUrl: z.string().trim().url().max(500).nullable(),
    isFeatured: z.boolean(),
    isAvailable: z.boolean(),
    sortOrder: z.number().int().min(0).max(10_000),
    modifierGroups: z.array(modifierGroupInputSchema).max(10),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

// ───────────── Tables ─────────────

export const tableSchema = z.object({
  label: z.string().trim().min(1, 'Label is required').max(20),
  seats: z.number().int().min(1).max(50).default(4),
});
export type TableInput = z.infer<typeof tableSchema>;

export const updateTableSchema = z
  .object({
    label: z.string().trim().min(1).max(20),
    seats: z.number().int().min(1).max(50),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const bulkTablesSchema = z.object({
  prefix: z.string().trim().max(10).default('T'),
  from: z.number().int().min(1).max(999),
  to: z.number().int().min(1).max(999),
  seats: z.number().int().min(1).max(50).default(4),
}).refine((v) => v.to >= v.from && v.to - v.from < 100, { message: 'Create between 1 and 100 tables at a time', path: ['to'] });

// ───────────── Orders ─────────────

export const ORDER_STATUSES = ['NEW', 'PREPARING', 'READY', 'SERVED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const orderLineSchema = z.object({
  menuItemId: uuid,
  quantity: z.number().int().min(1, 'Quantity must be at least 1').max(50, 'Maximum 50 per item'),
  modifierIds: z.array(uuid).max(20).default([]),
  notes: z.string().trim().max(200).optional(),
});

export const placeOrderSchema = z.object({
  /** Client-generated; re-sending the same key returns the original order instead of a duplicate. */
  idempotencyKey: uuid,
  notes: z.string().trim().max(300).optional(),
  items: z.array(orderLineSchema).min(1, 'Your order is empty').max(30, 'Too many lines in one order'),
});
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

export const updateOrderStatusSchema = z.object({
  status: z.enum(['PREPARING', 'READY', 'SERVED', 'CANCELLED']),
  reason: z.string().trim().max(200).optional(),
});
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;

/** Allowed status moves. Cancelling something already being cooked needs a manager or owner. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

// ───────────── Realtime ─────────────

export const REALTIME_EVENTS = {
  ORDER_CREATED: 'order.created',
  ORDER_UPDATED: 'order.updated',
  TABLE_UPDATED: 'table.updated',
  SESSION_UPDATED: 'session.updated',
  MENU_UPDATED: 'menu.updated',
  PAYMENT_UPDATED: 'payment.updated',
} as const;
export type RealtimeEvent = (typeof REALTIME_EVENTS)[keyof typeof REALTIME_EVENTS];

export interface RealtimePayload {
  orderId?: string;
  tableId?: string;
  sessionId?: string;
  status?: string;
  tableLabel?: string;
  orderNumber?: number;
}
