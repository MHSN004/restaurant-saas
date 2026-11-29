import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ORDER_STATUSES,
  REALTIME_EVENTS,
  Roles as R,
  placeOrderSchema,
  updateOrderStatusSchema,
  type OrderStatus,
  type PlaceOrderInput,
  type UpdateOrderStatusInput,
  type WaiterBoardDto,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { tenantId } from '../tenant/tenant.util';
import { toBillDto } from './mappers';
import { OrdersService } from './orders.service';
import { listPendingPayments } from '../billing/pending';

@Controller()
export class StaffOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly realtime: RealtimeService,
  ) {}

  // ── Kitchen ──

  @Get('kitchen/orders')
  @Roles(R.KITCHEN, R.MANAGER, R.OWNER)
  kitchenQueue(@CurrentUser() user: AuthUser) {
    return this.orders.listActive(tenantId(user), ['NEW', 'PREPARING', 'READY']);
  }

  // ── Shared: change an order's status (role rules enforced in the service) ──

  @Patch('orders/:id/status')
  @Roles(R.KITCHEN, R.WAITER, R.MANAGER, R.OWNER)
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateOrderStatusSchema)) body: UpdateOrderStatusInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orders.updateStatus(tenantId(user), id, body, { id: user.id, role: user.role });
  }

  // ── Waiter ──

  @Get('waiter/board')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  async board(@CurrentUser() user: AuthUser): Promise<WaiterBoardDto> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const [tables, readyOrders, pendingPayments] = await Promise.all([
      db.diningTable.findMany({
        where: { restaurantId: rid, isActive: true },
        orderBy: { label: 'asc' },
        include: {
          sessions: {
            where: { status: 'OPEN' },
            take: 1,
            include: { bill: true, orders: { select: { status: true } } },
          },
        },
      }),
      this.orders.listActive(rid, ['READY']),
      listPendingPayments(this.prisma, rid),
    ]);
    return {
      readyOrders,
      pendingPayments,
      tables: tables.map((t) => {
        const s = t.sessions[0];
        const counts = Object.fromEntries(ORDER_STATUSES.map((st) => [st, 0])) as Record<OrderStatus, number>;
        s?.orders.forEach((o) => (counts[o.status as OrderStatus] += 1));
        return {
          id: t.id,
          label: t.label,
          seats: t.seats,
          qrToken: t.qrToken,
          status: t.status,
          isActive: t.isActive,
          session: s ? { id: s.id, openedAt: s.openedAt.toISOString(), bill: toBillDto(s.bill), counts } : null,
        };
      }),
    };
  }

  /** Waiter places an order for a table (guest without a phone, or needing help). */
  @Post('waiter/tables/:tableId/orders')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  async placeForTable(
    @Param('tableId', ParseUUIDPipe) tableId: string,
    @Body(new ZodPipe(placeOrderSchema)) body: PlaceOrderInput,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { order, duplicate } = await this.orders.placeOrder(
      { restaurantId: tenantId(user), tableId, source: 'STAFF', userId: user.id },
      body,
    );
    res.status(duplicate ? 200 : 201);
    return order;
  }

  @Get('waiter/sessions/:id')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  session(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.orders.getSession(tenantId(user), id);
  }

  /** Clear the "needs assistance" flag once someone has gone to the table. */
  @Post('waiter/tables/:tableId/acknowledge')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  @HttpCode(200)
  async acknowledge(@Param('tableId', ParseUUIDPipe) tableId: string, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const table = await db.diningTable.findFirst({
      where: { id: tableId, restaurantId: rid },
      include: { sessions: { where: { status: 'OPEN' }, select: { id: true }, take: 1 } },
    });
    if (!table) throw new NotFoundException({ code: 'TABLE_NOT_FOUND', message: 'Table not found.' });
    const status = table.sessions.length > 0 ? 'OCCUPIED' : 'AVAILABLE';
    await db.diningTable.update({ where: { id: tableId }, data: { status } });
    this.realtime.toStaff(rid, REALTIME_EVENTS.TABLE_UPDATED, { tableId, status });
    return { ok: true, status };
  }

  @Post('waiter/sessions/:id/close')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  @HttpCode(200)
  async closeEmpty(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.orders.closeEmptySession(tenantId(user), id, user.id);
    return { ok: true };
  }
}
