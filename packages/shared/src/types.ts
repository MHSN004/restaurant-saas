import type { Role } from './roles';
import type { Plan, RestaurantStatus, SubscriptionStatus } from './schemas';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  restaurantId: string | null;
  restaurant: { id: string; name: string; slug: string } | null;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

export interface SubscriptionDto {
  id: string;
  plan: Plan;
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

export interface RestaurantDto {
  id: string;
  name: string;
  slug: string;
  status: RestaurantStatus;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  phone: string | null;
  address: string | null;
  currency: string;
  createdAt: string;
  subscription: SubscriptionDto | null;
}
