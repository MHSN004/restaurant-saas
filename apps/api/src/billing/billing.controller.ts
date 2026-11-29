import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  createParamDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import {
  Roles as R,
  broadcastSchema,
  couponCodeSchema,
  offerSchema,
  paymentSettingsSchema,
  pushSubscriptionSchema,
  rejectPaymentSchema,
  requestPaymentSchema,
  reviewSchema,
  settleCashSchema,
  updateOfferSchema,
  type OfferInput,
  type PaymentSettingsInput,
  type PublicOfferDto,
  type RequestPaymentInput,
  type ReviewInput,
  type ReviewSummaryDto,
} from '@rs/shared';
import { CurrentUser, Public, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { TableSessionGuard } from '../ordering/public.controller';
import type { TableTokenPayload } from '../realtime/table-token.service';
import { toIssuedOffer } from '../ordering/mappers';
import { tenantId } from '../tenant/tenant.util';
import { BillingService } from './billing.service';
import { PushService } from './push.service';

const TableCtx = createParamDecorator((_d: unknown, ctx: ExecutionContext): TableTokenPayload => {
  return ctx.switchToHttp().getRequest<Request & { table: TableTokenPayload }>().table;
});

// ───────────────────────── Guest ─────────────────────────

@Controller('public')
@Public()
export class GuestBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  @Post('session/pay')
  @HttpCode(200)
  @UseGuards(TableSessionGuard)
  pay(@TableCtx() t: TableTokenPayload, @Body(new ZodPipe(requestPaymentSchema)) body: RequestPaymentInput) {
    return this.billing.requestPayment(t.rid, t.sid, body);
  }

  @Post('session/pay/cancel')
  @HttpCode(200)
  @UseGuards(TableSessionGuard)
  cancel(@TableCtx() t: TableTokenPayload) {
    return this.billing.cancelRequest(t.rid, t.sid);
  }

  @Post('session/review')
  @UseGuards(TableSessionGuard)
  async review(@TableCtx() t: TableTokenPayload, @Body(new ZodPipe(reviewSchema)) body: ReviewInput) {
    const db = this.prisma.tenant(t.rid);
    const bill = await db.bill.findFirst({ where: { sessionId: t.sid, restaurantId: t.rid }, select: { id: true, status: true } });
    if (!bill) throw new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'Table session not found.' });
    if (bill.status !== 'PAID') {
      throw new ConflictException({ code: 'NOT_PAID', message: 'You can leave a review once the bill is paid.' });
    }
    try {
      const r = await db.review.create({
        data: { restaurantId: t.rid, billId: bill.id, foodRating: body.foodRating, serviceRating: body.serviceRating, comment: body.comment || null },
      });
      return { id: r.id, ok: true };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'Thanks — you already reviewed this visit.' });
      }
      throw err;
    }
  }

  /** Public loyalty offer page (the link a guest saves). */
  @Get('offers/:code')
  async offer(@Param('code') code: string): Promise<PublicOfferDto> {
    const parsed = couponCodeSchema.safeParse(code);
    if (!parsed.success) throw this.offerNotFound();
    const issue = await this.prisma.offerIssue.findUnique({
      where: { code: parsed.data },
      include: {
        offer: true,
        restaurant: { select: { name: true, slug: true, logoUrl: true, primaryColor: true, accentColor: true, status: true } },
      },
    });
    if (!issue || issue.restaurant.status !== 'ACTIVE') throw this.offerNotFound();
    const { status: _s, ...restaurant } = issue.restaurant;
    return { ...toIssuedOffer(issue), restaurant, pushAvailable: this.push.enabled, vapidPublicKey: this.push.publicKey };
  }

  @Post('offers/:code/push')
  @HttpCode(200)
  async subscribe(@Param('code') code: string, @Body(new ZodPipe(pushSubscriptionSchema)) body: z.infer<typeof pushSubscriptionSchema>) {
    if (!this.push.enabled) throw new ConflictException({ code: 'PUSH_DISABLED', message: 'Notifications are not available.' });
    const parsed = couponCodeSchema.safeParse(code);
    if (!parsed.success) throw this.offerNotFound();
    const issue = await this.prisma.offerIssue.findUnique({ where: { code: parsed.data }, select: { id: true, restaurantId: true } });
    if (!issue) throw this.offerNotFound();
    // Endpoint is globally unique; re-subscribing moves it to this restaurant/offer.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: body.endpoint },
      create: { restaurantId: issue.restaurantId, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, offerIssueId: issue.id },
      update: { restaurantId: issue.restaurantId, p256dh: body.keys.p256dh, auth: body.keys.auth, offerIssueId: issue.id },
    });
    return { ok: true };
  }

  private offerNotFound() {
    return new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'This offer link isn’t valid.' });
  }
}

// ───────────────────────── Staff: payments ─────────────────────────

@Controller()
export class StaffBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('payments/pending')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  pending(@CurrentUser() user: AuthUser) {
    return this.billing.listPending(tenantId(user));
  }

  @Post('payments/:id/confirm')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  @HttpCode(200)
  confirm(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.billing.confirm(tenantId(user), id, user.id);
  }

  @Post('payments/:id/reject')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  @HttpCode(200)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(rejectPaymentSchema)) body: { reason: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.reject(tenantId(user), id, body.reason, user.id);
  }

  @Post('waiter/sessions/:id/settle-cash')
  @Roles(R.WAITER, R.MANAGER, R.OWNER)
  @HttpCode(200)
  settleCash(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(settleCashSchema)) body: { idempotencyKey: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.billing.settleCash(tenantId(user), id, body.idempotencyKey, user.id);
  }

  @Get('restaurant/payment-settings')
  @Roles(R.OWNER, R.MANAGER)
  async getSettings(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    return this.prisma.tenant(rid).restaurant.findUniqueOrThrow({
      where: { id: rid },
      select: { digitalPaymentsEnabled: true, paymentAccountTitle: true, paymentAccountNumber: true, paymentQrUrl: true, paymentInstructions: true },
    });
  }

  @Patch('restaurant/payment-settings')
  @Roles(R.OWNER)
  async updateSettings(@Body(new ZodPipe(paymentSettingsSchema)) body: PaymentSettingsInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const current = await db.restaurant.findUniqueOrThrow({ where: { id: rid } });
    const next = { ...current, ...body };
    if (next.digitalPaymentsEnabled && !next.paymentQrUrl && !next.paymentAccountNumber) {
      throw new ConflictException({
        code: 'PAYMENT_DETAILS_REQUIRED',
        message: 'Add your payment QR image or account number before turning on digital payments.',
      });
    }
    const updated = await db.restaurant.update({
      where: { id: rid },
      data: body,
      select: { digitalPaymentsEnabled: true, paymentAccountTitle: true, paymentAccountNumber: true, paymentQrUrl: true, paymentInstructions: true },
    });
    await this.audit.log({ restaurantId: rid, actorId: user.id, action: 'restaurant.payment_settings_updated', entity: 'restaurant', entityId: rid, meta: { fields: Object.keys(body) } });
    return updated;
  }
}

// ───────────────────────── Staff: offers & reviews ─────────────────────────

@Controller()
export class LoyaltyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  @Get('offers')
  @Roles(R.OWNER, R.MANAGER)
  async list(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const [offers, redeemed, subscribers] = await Promise.all([
      db.loyaltyOffer.findMany({ where: { restaurantId: rid }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { issues: true } } } }),
      db.offerIssue.groupBy({ by: ['offerId'], where: { restaurantId: rid, redeemedAt: { not: null } }, _count: { _all: true } }),
      db.pushSubscription.count({ where: { restaurantId: rid } }),
    ]);
    const redeemedBy = new Map(redeemed.map((r) => [r.offerId, r._count._all]));
    return {
      pushAvailable: this.push.enabled,
      subscribers,
      offers: offers.map(({ _count, ...o }) => ({ ...o, issued: _count.issues, redeemed: redeemedBy.get(o.id) ?? 0 })),
    };
  }

  @Post('offers')
  @Roles(R.OWNER, R.MANAGER)
  create(@Body(new ZodPipe(offerSchema)) body: OfferInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    return this.prisma.tenant(rid).loyaltyOffer.create({ data: { ...body, description: body.description ?? null, restaurantId: rid } });
  }

  @Patch('offers/:id')
  @Roles(R.OWNER, R.MANAGER)
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateOfferSchema)) body: Record<string, unknown>, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const found = await db.loyaltyOffer.findFirst({ where: { id, restaurantId: rid }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found.' });
    return db.loyaltyOffer.update({ where: { id }, data: body });
  }

  @Delete('offers/:id')
  @Roles(R.OWNER, R.MANAGER)
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const found = await db.loyaltyOffer.findFirst({ where: { id, restaurantId: rid }, include: { _count: { select: { issues: true } } } });
    if (!found) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer not found.' });
    if (found._count.issues > 0) {
      throw new ConflictException({ code: 'OFFER_ISSUED', message: 'Guests already hold codes for this offer. Turn it off instead of deleting.' });
    }
    await db.loyaltyOffer.delete({ where: { id } });
  }

  @Post('offers/broadcast')
  @Roles(R.OWNER, R.MANAGER)
  @HttpCode(200)
  async broadcast(@Body(new ZodPipe(broadcastSchema)) body: { title: string; body: string }, @CurrentUser() user: AuthUser) {
    if (!this.push.enabled) throw new ConflictException({ code: 'PUSH_DISABLED', message: 'Notifications are not set up on this server.' });
    const rid = tenantId(user);
    const r = await this.prisma.tenant(rid).restaurant.findUniqueOrThrow({ where: { id: rid }, select: { slug: true } });
    return this.push.broadcast(rid, { ...body, url: `/r/${r.slug}` });
  }

  @Get('reviews')
  @Roles(R.OWNER, R.MANAGER)
  async reviews(
    @CurrentUser() user: AuthUser,
    @Query(new ZodPipe(z.object({ low: z.enum(['true', 'false']).optional(), days: z.coerce.number().int().min(1).max(365).default(30) })))
    q: { low?: 'true' | 'false'; days: number },
  ): Promise<ReviewSummaryDto> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const since = new Date(Date.now() - q.days * 86_400_000);
    const lowWhere = { OR: [{ foodRating: { lte: 2 } }, { serviceRating: { lte: 2 } }] };
    const base = { restaurantId: rid, createdAt: { gte: since } };
    const [agg, lowCount, rows] = await Promise.all([
      db.review.aggregate({ where: base, _avg: { foodRating: true, serviceRating: true }, _count: { _all: true } }),
      db.review.count({ where: { ...base, ...lowWhere } }),
      db.review.findMany({
        where: q.low === 'true' ? { ...base, ...lowWhere } : base,
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { bill: { select: { total: true, table: { select: { label: true } } } } },
      }),
    ]);
    const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
    return {
      count: agg._count._all,
      avgFood: round(agg._avg.foodRating),
      avgService: round(agg._avg.serviceRating),
      lowCount,
      reviews: rows.map((r) => ({
        id: r.id,
        foodRating: r.foodRating,
        serviceRating: r.serviceRating,
        comment: r.comment,
        createdAt: r.createdAt.toISOString(),
        tableLabel: r.bill.table.label,
        billTotal: r.bill.total,
      })),
    };
  }
}
