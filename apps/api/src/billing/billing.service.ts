import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import {
  REALTIME_EVENTS,
  computeDiscount,
  type CustomerSessionDto,
  type PendingPaymentDto,
  type RequestPaymentInput,
} from '@rs/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AuditService } from '../common/audit.service';
import { OrdersService } from '../ordering/orders.service';
import { PaymentProviderRegistry } from './payment-providers';
import { listPendingPayments } from './pending';

type Tx = Prisma.TransactionClient;

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export function newCouponCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly providers: PaymentProviderRegistry,
  ) {}

  // ─────────────────────── Guest asks to pay ───────────────────────

  async requestPayment(restaurantId: string, sessionId: string, input: RequestPaymentInput): Promise<CustomerSessionDto> {
    const db = this.prisma.tenant(restaurantId);
    const prior = await db.payment.findFirst({ where: { restaurantId, idempotencyKey: input.idempotencyKey } });
    if (prior) return this.orders.getSession(restaurantId, sessionId);

    let tableId: string;
    try {
      tableId = await this.prisma.tenantTx(restaurantId, async (tx) => {
        const session = await tx.tableSession.findFirst({
          where: { id: sessionId, restaurantId },
          include: {
            bill: true,
            orders: { where: { status: { not: 'CANCELLED' } }, select: { id: true } },
            restaurant: { select: { digitalPaymentsEnabled: true } },
          },
        });
        if (!session || !session.bill) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
        const bill = session.bill;
        if (session.status !== 'OPEN' || bill.status === 'PAID') {
          throw new ConflictException({ code: 'BILL_PAID', message: 'This bill is already paid.' });
        }
        if (bill.status === 'PAYMENT_REQUESTED') {
          throw new ConflictException({ code: 'PAYMENT_PENDING', message: 'A payment is already waiting for staff to confirm.' });
        }
        if (session.orders.length === 0 || bill.subtotal <= 0) {
          throw new ConflictException({ code: 'NOTHING_TO_PAY', message: 'There is nothing to pay yet.' });
        }

        // Optional loyalty coupon, applied at payment time against the final subtotal.
        let discount = 0;
        let offerIssueId: string | null = null;
        if (input.couponCode) {
          const issue = await tx.offerIssue.findFirst({
            where: { code: input.couponCode, restaurantId },
            include: { offer: true },
          });
          if (!issue) throw new ConflictException({ code: 'COUPON_INVALID', message: 'That offer code is not valid here.' });
          if (issue.redeemedAt) throw new ConflictException({ code: 'COUPON_USED', message: 'That offer code has already been used.' });
          if (issue.expiresAt.getTime() < Date.now()) {
            throw new ConflictException({ code: 'COUPON_EXPIRED', message: 'That offer code has expired.' });
          }
          const claimed = await tx.offerIssue.updateMany({
            where: { id: issue.id, redeemedAt: null },
            data: { redeemedAt: new Date(), redeemedBillId: bill.id },
          });
          if (claimed.count === 0) throw new ConflictException({ code: 'COUPON_USED', message: 'That offer code has already been used.' });
          discount = computeDiscount(bill.subtotal, issue.offer.discountType, issue.offer.discountValue);
          offerIssueId = issue.id;
        }

        const total = bill.subtotal - discount;
        const provider = this.providers.forMethod(input.method);
        const { reference } = provider.prepare({
          amount: total,
          reference: input.reference,
          restaurant: session.restaurant,
        });

        await tx.payment.create({
          data: {
            restaurantId,
            billId: bill.id,
            method: input.method,
            provider: provider.code,
            amount: total,
            reference,
            idempotencyKey: input.idempotencyKey,
          },
        });
        await tx.bill.update({
          where: { id: bill.id },
          data: { status: 'PAYMENT_REQUESTED', paymentMethod: input.method, discount, total, offerIssueId },
        });
        return session.tableId;
      });
    } catch (err) {
      // Same key raced, or a second pending payment hit the one-pending-per-bill index.
      if (isUniqueViolation(err)) {
        const again = await db.payment.findFirst({ where: { restaurantId, idempotencyKey: input.idempotencyKey } });
        if (again) return this.orders.getSession(restaurantId, sessionId);
        throw new ConflictException({ code: 'PAYMENT_PENDING', message: 'A payment is already waiting for staff to confirm.' });
      }
      throw err;
    }

    this.notify(restaurantId, sessionId, tableId);
    return this.orders.getSession(restaurantId, sessionId);
  }

  /** Guest changes their mind (e.g. switch from cash to digital) before staff confirm. */
  async cancelRequest(restaurantId: string, sessionId: string): Promise<CustomerSessionDto> {
    const tableId = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const bill = await tx.bill.findFirst({ where: { sessionId, restaurantId } });
      if (!bill) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
      const pending = await tx.payment.findFirst({ where: { billId: bill.id, status: 'PENDING' } });
      if (!pending) throw new ConflictException({ code: 'NO_PENDING_PAYMENT', message: 'There is no payment to cancel.' });
      await this.failPayment(tx, pending.id, bill.id, 'Cancelled by guest');
      return bill.tableId;
    });
    this.notify(restaurantId, sessionId, tableId);
    return this.orders.getSession(restaurantId, sessionId);
  }

  // ─────────────────────── Staff side ───────────────────────

  listPending(restaurantId: string): Promise<PendingPaymentDto[]> {
    return listPendingPayments(this.prisma, restaurantId);
  }

  async confirm(restaurantId: string, paymentId: string, actorId: string): Promise<{ ok: true; offerCode: string | null }> {
    const result = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const payment = await tx.payment.findFirst({ where: { id: paymentId, restaurantId }, include: { bill: true } });
      if (!payment) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });
      const claimed = await tx.payment.updateMany({
        where: { id: paymentId, status: 'PENDING' },
        data: { status: 'CONFIRMED', confirmedById: actorId, confirmedAt: new Date() },
      });
      if (claimed.count === 0) {
        throw new ConflictException({ code: 'PAYMENT_NOT_PENDING', message: 'This payment was already handled.' });
      }
      const offerCode = await this.closeBill(tx, restaurantId, payment.bill, payment.method, actorId);
      return { sessionId: payment.bill.sessionId, tableId: payment.bill.tableId, offerCode, amount: payment.amount, method: payment.method };
    });
    await this.audit.log({
      restaurantId,
      actorId,
      action: 'payment.confirmed',
      entity: 'payment',
      entityId: paymentId,
      meta: { amount: result.amount, method: result.method },
    });
    this.notify(restaurantId, result.sessionId, result.tableId);
    return { ok: true, offerCode: result.offerCode };
  }

  async reject(restaurantId: string, paymentId: string, reason: string, actorId: string): Promise<{ ok: true }> {
    const result = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const payment = await tx.payment.findFirst({ where: { id: paymentId, restaurantId }, include: { bill: true } });
      if (!payment) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });
      if (payment.status !== 'PENDING') {
        throw new ConflictException({ code: 'PAYMENT_NOT_PENDING', message: 'This payment was already handled.' });
      }
      await this.failPayment(tx, payment.id, payment.billId, reason);
      return { sessionId: payment.bill.sessionId, tableId: payment.bill.tableId };
    });
    await this.audit.log({ restaurantId, actorId, action: 'payment.rejected', entity: 'payment', entityId: paymentId, meta: { reason } });
    this.notify(restaurantId, result.sessionId, result.tableId);
    return { ok: true };
  }

  /** Waiter takes cash at the table without the guest pressing "Pay". */
  async settleCash(restaurantId: string, sessionId: string, idempotencyKey: string, actorId: string): Promise<{ ok: true }> {
    const db = this.prisma.tenant(restaurantId);
    const prior = await db.payment.findFirst({ where: { restaurantId, idempotencyKey } });
    if (prior) return { ok: true };

    const result = await this.prisma.tenantTx(restaurantId, async (tx) => {
      const session = await tx.tableSession.findFirst({
        where: { id: sessionId, restaurantId },
        include: { bill: true, orders: { where: { status: { not: 'CANCELLED' } }, select: { id: true } } },
      });
      if (!session || !session.bill) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
      if (session.bill.status === 'PAID' || session.status !== 'OPEN') {
        throw new ConflictException({ code: 'BILL_PAID', message: 'This bill is already paid.' });
      }
      if (session.bill.status === 'PAYMENT_REQUESTED') {
        throw new ConflictException({
          code: 'PAYMENT_PENDING',
          message: 'The guest already started a payment. Confirm or reject it in the payments list.',
        });
      }
      if (session.orders.length === 0 || session.bill.total <= 0) {
        throw new ConflictException({ code: 'NOTHING_TO_PAY', message: 'There is nothing to pay. Use “Free table” instead.' });
      }
      await tx.payment.create({
        data: {
          restaurantId,
          billId: session.bill.id,
          method: 'CASH',
          provider: 'cash',
          amount: session.bill.total,
          status: 'CONFIRMED',
          idempotencyKey,
          confirmedById: actorId,
          confirmedAt: new Date(),
        },
      });
      await this.closeBill(tx, restaurantId, session.bill, 'CASH', actorId);
      return { tableId: session.tableId, amount: session.bill.total };
    });
    await this.audit.log({ restaurantId, actorId, action: 'payment.cash_settled', entity: 'table_session', entityId: sessionId, meta: { amount: result.amount } });
    this.notify(restaurantId, sessionId, result.tableId);
    return { ok: true };
  }

  // ─────────────────────── Internals ───────────────────────

  /** Marks the bill paid, closes the session, frees the table; digital payments earn a loyalty offer. */
  private async closeBill(
    tx: Tx,
    restaurantId: string,
    bill: { id: string; sessionId: string; tableId: string },
    method: 'CASH' | 'DIGITAL',
    actorId: string,
  ): Promise<string | null> {
    const now = new Date();
    await tx.bill.update({ where: { id: bill.id }, data: { status: 'PAID', paidAt: now, settledById: actorId, paymentMethod: method } });
    await tx.tableSession.update({ where: { id: bill.sessionId }, data: { status: 'CLOSED', closedAt: now } });
    await tx.diningTable.update({ where: { id: bill.tableId }, data: { status: 'AVAILABLE' } });

    if (method !== 'DIGITAL') return null;
    const offer = await tx.loyaltyOffer.findFirst({ where: { restaurantId, isActive: true }, orderBy: { createdAt: 'desc' } });
    if (!offer) return null;
    const code = newCouponCode();
    await tx.offerIssue.create({
      data: {
        restaurantId,
        offerId: offer.id,
        billId: bill.id,
        code,
        expiresAt: new Date(now.getTime() + offer.validDays * 86_400_000),
      },
    });
    return code;
  }

  /** Fails a pending payment and re-opens the bill, releasing any coupon it used. */
  private async failPayment(tx: Tx, paymentId: string, billId: string, reason: string): Promise<void> {
    await tx.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', failureReason: reason } });
    const bill = await tx.bill.findUniqueOrThrow({ where: { id: billId } });
    if (bill.offerIssueId) {
      await tx.offerIssue.update({ where: { id: bill.offerIssueId }, data: { redeemedAt: null, redeemedBillId: null } });
    }
    await tx.bill.update({
      where: { id: billId },
      data: { status: 'OPEN', paymentMethod: null, discount: 0, total: bill.subtotal, offerIssueId: null },
    });
  }

  private notify(restaurantId: string, sessionId: string, tableId: string): void {
    this.realtime.toStaffAndSession(restaurantId, sessionId, REALTIME_EVENTS.PAYMENT_UPDATED, { sessionId, tableId });
    this.realtime.toStaff(restaurantId, REALTIME_EVENTS.TABLE_UPDATED, { tableId, sessionId });
  }
}
