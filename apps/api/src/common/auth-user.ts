import type { Role } from '@rs/shared';

export interface AuthUser {
  id: string;
  role: Role;
  restaurantId: string | null;
}

export interface JwtPayload {
  sub: string;
  role: Role;
  rid: string | null;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}
