import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';

/** Restaurant id of the signed-in staff member; Super Admins have none. */
export function tenantId(user: AuthUser): string {
  if (!user.restaurantId) {
    throw new ForbiddenException({ code: 'NO_TENANT', message: 'This action needs a restaurant account.' });
  }
  return user.restaurantId;
}
