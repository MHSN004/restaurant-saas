import type { Plan, RestaurantDto, Role, SubscriptionStatus } from '@rs/shared';

export interface AdminRestaurant extends RestaurantDto {
  _count: { users: number; tables: number };
}

export interface AdminStats {
  restaurants: { active: number; suspended: number; total: number };
  subscriptions: { trial: number; paid: number };
  pendingPayments: number;
}

export interface SubscriptionPaymentDto {
  id: string;
  restaurantId: string;
  plan: Plan;
  months: number;
  amount: number;
  method: string;
  reference: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  note: string | null;
  createdAt: string;
  reviewedAt: string | null;
  restaurant?: { id: string; name: string; slug: string };
}

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export const SUB_TONE: Record<SubscriptionStatus, 'green' | 'blue' | 'amber' | 'red'> = {
  ACTIVE: 'green',
  TRIAL: 'blue',
  PAST_DUE: 'amber',
  EXPIRED: 'red',
};
