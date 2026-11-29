import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Roles as R,
  createRestaurantSchema,
  reviewSubscriptionPaymentSchema,
  updateRestaurantStatusSchema,
  type CreateRestaurantInput,
  type ReviewSubscriptionPaymentInput,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AdminService } from './admin.service';

const listQuery = z.object({
  search: z.string().max(100).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
});
const paymentsQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional() });

@Controller('admin')
@Roles(R.SUPER_ADMIN)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  stats() {
    return this.admin.stats();
  }

  @Get('restaurants')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.admin.listRestaurants(q.search, q.status);
  }

  @Get('restaurants/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getRestaurant(id);
  }

  @Post('restaurants')
  create(@Body(new ZodPipe(createRestaurantSchema)) body: CreateRestaurantInput, @CurrentUser() user: AuthUser) {
    return this.admin.createRestaurant(body, user.id);
  }

  @Patch('restaurants/:id/status')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateRestaurantStatusSchema)) body: z.infer<typeof updateRestaurantStatusSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setStatus(id, body.status, body.reason, user.id);
  }

  @Get('subscription-payments')
  payments(@Query(new ZodPipe(paymentsQuery)) q: z.infer<typeof paymentsQuery>) {
    return this.admin.listSubscriptionPayments(q.status);
  }

  @Post('subscription-payments/:id/review')
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(reviewSubscriptionPaymentSchema)) body: ReviewSubscriptionPaymentInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.reviewSubscriptionPayment(id, body, user.id);
  }
}
