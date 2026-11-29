import { Module } from '@nestjs/common';
import { OrderingModule } from '../ordering/ordering.module';
import { GuestBillingController, LoyaltyController, StaffBillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PaymentProviderRegistry } from './payment-providers';
import { PushService } from './push.service';

@Module({
  imports: [OrderingModule],
  controllers: [GuestBillingController, StaffBillingController, LoyaltyController],
  providers: [BillingService, PaymentProviderRegistry, PushService],
})
export class BillingModule {}
