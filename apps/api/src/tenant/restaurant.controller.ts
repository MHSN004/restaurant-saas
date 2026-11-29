import { Body, Controller, Get, NotFoundException, Patch } from '@nestjs/common';
import { Roles as R, updateBrandingSchema, type UpdateBrandingInput } from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { tenantId } from './tenant.util';

@Controller('restaurant')
@Roles(R.OWNER, R.MANAGER, R.WAITER, R.KITCHEN)
export class RestaurantController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async current(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const restaurant = await this.prisma.tenant(rid).restaurant.findUnique({
      where: { id: rid },
      include: { subscription: true },
    });
    if (!restaurant) throw new NotFoundException({ message: 'Restaurant not found.' });
    return restaurant;
  }

  @Patch('branding')
  @Roles(R.OWNER, R.MANAGER)
  async updateBranding(
    @Body(new ZodPipe(updateBrandingSchema)) body: UpdateBrandingInput,
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const updated = await this.prisma.tenant(rid).restaurant.update({
      where: { id: rid },
      data: body,
      include: { subscription: true },
    });
    await this.audit.log({
      restaurantId: rid,
      actorId: user.id,
      action: 'restaurant.branding_updated',
      entity: 'restaurant',
      entityId: rid,
      meta: { fields: Object.keys(body) },
    });
    return updated;
  }
}
