import { z } from 'zod';

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Ingredients',
  'Salaries',
  'Rent',
  'Utilities',
  'Gas',
  'Maintenance',
  'Packaging',
  'Marketing',
  'Other',
] as const;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-30')
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Invalid date');

export const expenseSchema = z.object({
  category: z.string().trim().min(2, 'Choose a category').max(40),
  description: z.string().trim().max(200).nullish(),
  /** paisa */
  amount: z.number().int().positive('Amount must be more than zero').max(10_000_000_000),
  spentOn: isoDate,
});
export type ExpenseInput = z.infer<typeof expenseSchema>;

export const updateExpenseSchema = z
  .object({
    category: z.string().trim().min(2).max(40),
    description: z.string().trim().max(200).nullable(),
    amount: z.number().int().positive().max(10_000_000_000),
    spentOn: isoDate,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const dateRangeSchema = z
  .object({ from: isoDate, to: isoDate, category: z.string().trim().max(40).optional() })
  .refine((r) => r.from <= r.to, { message: '"From" must be before "to"', path: ['from'] })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= 366, { message: 'Choose at most one year', path: ['to'] });
export type DateRange = z.infer<typeof dateRangeSchema>;

export interface ExpenseDto {
  id: string;
  category: string;
  description: string | null;
  amount: number;
  spentOn: string; // YYYY-MM-DD
  createdAt: string;
}

export interface FinanceSummaryDto {
  from: string;
  to: string;
  revenue: number;
  cashRevenue: number;
  digitalRevenue: number;
  discounts: number;
  bills: number;
  averageBill: number;
  expenses: number;
  netProfit: number;
  expensesByCategory: { category: string; amount: number }[];
  daily: { date: string; revenue: number; expenses: number }[];
}

export interface ActivityDto {
  date: string;
  orders: { total: number; new: number; preparing: number; ready: number; served: number; cancelled: number };
  openTables: number;
  totalTables: number;
  paymentsConfirmed: number;
  pendingPayments: number;
  avgPrepMinutes: number | null;
  topItems: { name: string; quantity: number }[];
  reviews: { count: number; low: number };
  feed: { id: string; action: string; actor: string | null; createdAt: string; meta: unknown }[];
}
