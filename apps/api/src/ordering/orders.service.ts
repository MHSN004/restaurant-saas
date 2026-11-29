import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  REALTIME_EVENTS,
  canTransition,
  type CustomerSessionDto,
  type OrderDto,
  type OrderStatus,
  type PlaceOrderInput,
  type Role,
  type UpdateOrderStatusInput,
} from '@rs/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AuditService } from '../common/audit.service';
import { menuItemInclude, orderInclude, toBillDto, toIssuedOffer, toOrderDto } from './mappers';

type Tx = Prisma.TransactionClient;

export interface PlaceOrderContext {
  restaurantId: string;
  tableId: string;
  /** Existing session to order into (customer). Staff orders open one if needed. */
  sessionId?: string;
  source: 'CUSTOMER' | 'STAFF';
  userId?: string;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  // ─────────────────────── Sessions ───────────────────────

  /**
   * Returns the table's open session, creating it (and its bill) if none exists.
   * Safe under concurrency: a partial unique index allows only one OPEN session per table.
   */
  async openOrJoinSession(restaurantId: string, tableId: string): Promise<{ id: string; created: boolean }> {
    const attempt = () =>
      this.prisma.tenantTx(restaurantId, async (tx) => {
        const table = await tx.diningTable.findFirst({ where: { id: tableId, restaurantId } });
        if (!table || !table.isActive) {
          throw new NotFoundException({ code: 'TABLE_NOT_FOUND', message: 'This table is not available.' });
        }
        const existing = await tx.tableSession.findFirst({ where: { tableId, status: 'OPEN' }, select: { id: true } });
        if (existing) return { id: existing.id, created: false };
        const session = await tx.tableSession.create({ data: { restaurantId, tableId } });
        await tx.bill.create({ data: { restaurantId, sessionId: session.id, tableId } });
        if (table.status === 'AVAILABLE') {
          await tx.diningTable.update({ where: { id: tableId }, data: { status: 'OCCUPIED' } });
        }
        return { id: session.id, created: true };
      });

    let result: { id: string; created: boolean };
    try {
      result = await attempt();
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      result = await attempt(); // lost the race; the other request's session now exists
    }
    if (result.created) {
      this.realtime.toStaff(restaurantId, REALTIME_EVENTS.TABLE_UPDATED, { tableId, sessionId: result.id });
    }
    return result;
  }

  async getSession(restaurantId: string, sessionId: string): Promise<CustomerSessionDto> {
    const db = this.prisma.tenant(restaurantId);
    const session = await db.tableSession.findFirst({
      where: { id: sessionId, restaurantId },
      include: {
        table: { select: { id: true, label: true, status: true } },
        restaurant: {
          select: {
            digitalPaymentsEnabled: true,
            paymentAccountTitle: true,
            paymentAccountNumber: true,
            paymentQrUrl: true,
            paymentInstructions: true,
          },
        },
        bill: {
          include: {
            payments: { where: { status: { not: 'FAILED' } }, orderBy: { createdAt: 'desc' }, take: 1 },
            offerIssues: { include: { offer: true }, orderBy: { createdAt: 'desc' }, take: 1 },
            review: { select: { id: true } },
          },
        },
        orders: { include: orderInclude, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!session) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
    const payment = session.bill?.payments[0];
    const issue = session.bill?.offerIssues[0];
    return {
      sessionId: session.id,
      status: session.status,
      table: session.table,
      bill: toBillDto(session.bill),
      orders: session.orders.map(toOrderDto),
      payment: payment
        ? {
            id: payment.id,
            method: payment.method,
            provider: payment.provider,
            amount: payment.amount,
            status: payment.status,
            reference: payment.reference,
            createdAt: payment.createdAt.toISOString(),
            confirmedAt: payment.confirmedAt?.toISOString() ?? null,
          }
        : null,
      offer: issue ? toIssuedOffer(issue) : null,
      reviewed: !!session.bill?.review,
      paymentInfo: session.restaurant,
    };
  }

  /** Close a session that has nothing to pay (e.g. accidental scan). Paid sessions close via billing. */
  async closeEmptySession(restaurantId: string, sessionId: string, userId: string): Promise<void> {
    const tableId = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const session = await tx.tableSession.findFirst({
        where: { id: sessionId, restaurantId },
        include: { bill: true, orders: { where: { status: { not: 'CANCELLED' } }, select: { id: true } } },
      });
      if (!session) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
      if (session.status !== 'OPEN') throw new ConflictException({ code: 'SESSION_CLOSED', message: 'This table is already closed.' });
      if (session.orders.length > 0 || (session.bill?.total ?? 0) > 0) {
        throw new ConflictException({
          code: 'SESSION_HAS_ORDERS',
          message: 'This table has orders. Settle the bill instead of closing it.',
        });
      }
      await tx.tableSession.update({ where: { id: sessionId }, data: { status: 'CLOSED', closedAt: new Date() } });
      if (session.bill) await tx.bill.update({ where: { id: session.bill.id }, data: { status: 'VOID' } });
      await tx.diningTable.update({ where: { id: session.tableId }, data: { status: 'AVAILABLE' } });
      return session.tableId;
    });
    await this.audit.log({ restaurantId, actorId: userId, action: 'session.closed_empty', entity: 'table_session', entityId: sessionId });
    this.realtime.toStaffAndSession(restaurantId, sessionId, REALTIME_EVENTS.SESSION_UPDATED, { sessionId, tableId });
    this.realtime.toStaff(restaurantId, REALTIME_EVENTS.TABLE_UPDATED, { tableId, sessionId });
  }

  // ─────────────────────── Placing orders ───────────────────────

  async placeOrder(ctx: PlaceOrderContext, input: PlaceOrderInput): Promise<{ order: OrderDto; duplicate: boolean }> {
    const { restaurantId } = ctx;

    // Idempotency: the same key returns the original order instead of creating a duplicate.
    const prior = await this.findByIdempotencyKey(restaurantId, input.idempotencyKey);
    if (prior) return { order: prior, duplicate: true };

    const sessionId =
      ctx.sessionId ?? (await this.openOrJoinSession(restaurantId, ctx.tableId)).id;

    let order: OrderDto;
    try {
      order = await this.prisma.tenantTx(restaurantId, async (tx) => {
        const session = await tx.tableSession.findFirst({
          where: { id: sessionId, restaurantId, tableId: ctx.tableId },
          include: { bill: true, table: true },
        });
        if (!session || session.status !== 'OPEN' || !session.bill) {
          throw new ConflictException({
            code: 'SESSION_CLOSED',
            message: 'This table session has ended. Please scan the QR code again.',
          });
        }
        if (!session.table.isActive) {
          throw new ConflictException({ code: 'TABLE_INACTIVE', message: 'This table is not taking orders right now.' });
        }
        if (session.bill.status !== 'OPEN') {
          throw new ConflictException({
            code: 'BILL_LOCKED',
            message: 'Payment for this table has started. Ask your waiter to add more items.',
          });
        }

        const lines = await this.priceLines(tx, restaurantId, input);
        const orderTotal = lines.reduce((s, l) => s + l.lineTotal, 0);

        const seq = await tx.restaurant.update({
          where: { id: restaurantId },
          data: { orderSeq: { increment: 1 } },
          select: { orderSeq: true },
        });

        const created = await tx.order.create({
          data: {
            restaurantId,
            sessionId,
            tableId: ctx.tableId,
            billId: session.bill.id,
            number: seq.orderSeq,
            source: ctx.source,
            placedByUserId: ctx.userId,
            idempotencyKey: input.idempotencyKey,
            notes: input.notes,
            items: { create: lines.map((l) => ({ ...l, restaurantId })) },
          },
          include: orderInclude,
        });
        await tx.bill.update({
          where: { id: session.bill.id },
          data: { subtotal: { increment: orderTotal }, total: { increment: orderTotal } },
        });
        return toOrderDto(created);
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        // Two identical submissions raced; return the one that won.
        const winner = await this.findByIdempotencyKey(restaurantId, input.idempotencyKey);
        if (winner) return { order: winner, duplicate: true };
      }
      throw err;
    }

    this.realtime.toStaffAndSession(restaurantId, sessionId, REALTIME_EVENTS.ORDER_CREATED, {
      orderId: order.id,
      orderNumber: order.number,
      tableId: order.table.id,
      tableLabel: order.table.label,
      sessionId,
      status: order.status,
    });
    return { order, duplicate: false };
  }

  /** Server-side pricing and validation. Never trusts prices or availability from the client. */
  private async priceLines(tx: Tx, restaurantId: string, input: PlaceOrderInput) {
    const ids = [...new Set(input.items.map((i) => i.menuItemId))];
    const items = await tx.menuItem.findMany({
      where: { id: { in: ids }, restaurantId },
      include: { ...menuItemInclude, category: { select: { isActive: true } } },
    });
    const byId = new Map(items.map((i) => [i.id, i]));

    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new BadRequestException({ code: 'ITEM_NOT_FOUND', message: 'Some items are no longer on the menu.', details: { menuItemIds: missing } });
    }
    const unavailable = items.filter((i) => !i.isAvailable || !i.category.isActive);
    if (unavailable.length) {
      throw new ConflictException({
        code: 'ITEM_UNAVAILABLE',
        message: `Sorry, ${unavailable.map((i) => i.name).join(', ')} ${unavailable.length > 1 ? 'are' : 'is'} not available right now.`,
        details: { menuItemIds: unavailable.map((i) => i.id) },
      });
    }

    return input.items.map((line, position) => {
      const item = byId.get(line.menuItemId)!;
      const chosen = new Set(line.modifierIds);
      if (chosen.size !== line.modifierIds.length) {
        throw new BadRequestException({ code: 'INVALID_OPTIONS', message: `Duplicate options selected for ${item.name}.` });
      }
      const allMods = new Map(item.modifierGroups.flatMap((g) => g.modifiers.map((m) => [m.id, { ...m, groupId: g.id }] as const)));
      for (const id of chosen) {
        const m = allMods.get(id);
        if (!m) throw new BadRequestException({ code: 'INVALID_OPTIONS', message: `An option you picked doesn't belong to ${item.name}.` });
        if (!m.isAvailable) throw new ConflictException({ code: 'OPTION_UNAVAILABLE', message: `${m.name} is not available right now.` });
      }
      for (const g of item.modifierGroups) {
        const count = g.modifiers.filter((m) => chosen.has(m.id)).length;
        if (count < g.minSelect) {
          throw new BadRequestException({ code: 'INVALID_OPTIONS', message: `Choose at least ${g.minSelect} for "${g.name}" (${item.name}).` });
        }
        if (count > g.maxSelect) {
          throw new BadRequestException({ code: 'INVALID_OPTIONS', message: `Choose at most ${g.maxSelect} for "${g.name}" (${item.name}).` });
        }
      }
      const modifiers = [...chosen].map((id) => {
        const m = allMods.get(id)!;
        return { id: m.id, name: m.name, priceDelta: m.priceDelta };
      });
      const unitPrice = item.price + modifiers.reduce((s, m) => s + m.priceDelta, 0);
      return {
        menuItemId: item.id,
        nameSnapshot: item.name,
        unitPrice,
        quantity: line.quantity,
        modifiers: modifiers as unknown as Prisma.InputJsonValue,
        lineTotal: unitPrice * line.quantity,
        notes: line.notes,
        position,
      };
    });
  }

  private async findByIdempotencyKey(restaurantId: string, key: string): Promise<OrderDto | null> {
    const existing = await this.prisma.tenant(restaurantId).order.findFirst({
      where: { restaurantId, idempotencyKey: key },
      include: orderInclude,
    });
    return existing ? toOrderDto(existing) : null;
  }

  // ─────────────────────── Kitchen / waiter ───────────────────────

  async listActive(restaurantId: string, statuses: OrderStatus[]): Promise<OrderDto[]> {
    const rows = await this.prisma.tenant(restaurantId).order.findMany({
      where: { restaurantId, status: { in: statuses } },
      include: orderInclude,
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return rows.map(toOrderDto);
  }

  async updateStatus(
    restaurantId: string,
    orderId: string,
    input: UpdateOrderStatusInput,
    actor: { id: string; role: Role },
  ): Promise<OrderDto> {
    const allowedByRole: Record<string, readonly OrderStatus[]> = {
      KITCHEN: ['PREPARING', 'READY', 'CANCELLED'],
      WAITER: ['SERVED'],
      MANAGER: ['PREPARING', 'READY', 'SERVED', 'CANCELLED'],
      OWNER: ['PREPARING', 'READY', 'SERVED', 'CANCELLED'],
    };
    if (!allowedByRole[actor.role]?.includes(input.status)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Your role cannot set this status.' });
    }

    const { order, sessionId } = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const current = await tx.order.findFirst({ where: { id: orderId, restaurantId }, include: { items: true, bill: true } });
      if (!current) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
      const from = current.status as OrderStatus;
      if (!canTransition(from, input.status)) {
        throw new ConflictException({
          code: 'INVALID_TRANSITION',
          message: `Order #${current.number} is ${from.toLowerCase()} and can't be marked ${input.status.toLowerCase()}.`,
        });
      }
      if (input.status === 'CANCELLED') {
        if (from === 'PREPARING' && actor.role === 'KITCHEN') {
          throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Ask a manager to cancel an order that is being prepared.' });
        }
        if (current.bill.status !== 'OPEN') {
          throw new ConflictException({
            code: 'BILL_LOCKED',
            message: 'Payment for this table has started or finished, so orders can’t be cancelled now.',
          });
        }
      }
      // Guarded update: if someone else changed it a moment ago, don't overwrite their change.
      const stamp = input.status === 'READY' ? { readyAt: new Date() } : input.status === 'SERVED' ? { servedAt: new Date() } : {};
      const changed = await tx.order.updateMany({ where: { id: orderId, status: from }, data: { status: input.status, ...stamp } });
      if (changed.count === 0) {
        throw new ConflictException({ code: 'ORDER_CHANGED', message: 'This order was just updated by someone else. Refreshing…' });
      }
      await tx.orderItem.updateMany({ where: { orderId }, data: { status: input.status } });
      if (input.status === 'CANCELLED') {
        const amount = current.items.reduce((s, it) => s + it.lineTotal, 0);
        await tx.bill.update({
          where: { id: current.billId },
          data: { subtotal: { decrement: amount }, total: { decrement: amount } },
        });
      }
      const updated = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude });
      return { order: toOrderDto(updated), sessionId: current.sessionId };
    });

    if (input.status === 'CANCELLED') {
      await this.audit.log({
        restaurantId,
        actorId: actor.id,
        action: 'order.cancelled',
        entity: 'order',
        entityId: orderId,
        meta: { reason: input.reason, number: order.number },
      });
    }
    this.realtime.toStaffAndSession(restaurantId, sessionId, REALTIME_EVENTS.ORDER_UPDATED, {
      orderId,
      orderNumber: order.number,
      tableId: order.table.id,
      tableLabel: order.table.label,
      sessionId,
      status: order.status,
    });
    return order;
  }
}
