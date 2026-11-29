import { Module } from '@nestjs/common';
import { RestaurantController } from './restaurant.controller';
import { StaffController } from './staff.controller';
import { SubscriptionController } from './subscription.controller';

@Module({
  controllers: [RestaurantController, StaffController, SubscriptionController],
})
export class TenantModule {}
