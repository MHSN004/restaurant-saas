import { Module } from '@nestjs/common';
import { MenuController } from './menu.controller';
import { OrdersService } from './orders.service';
import { PublicController, TableSessionGuard } from './public.controller';
import { StaffOrdersController } from './staff-orders.controller';
import { TablesController } from './tables.controller';

@Module({
  controllers: [MenuController, TablesController, PublicController, StaffOrdersController],
  providers: [OrdersService, TableSessionGuard],
  exports: [OrdersService],
})
export class OrderingModule {}
