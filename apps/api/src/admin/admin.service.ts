import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CreateRestaurantInput, ReviewSubscriptionPaymentInput } from '@rs/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthService } from '../auth/auth.service';
import { hashPassword } from '../auth/password';

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  // Clamp end-of-month overflow (e.g. 31 Jan + 1 month -> 28/29 Feb, not 3 Mar).
  if (d.getUTCDate() < day) d.setUTCDate(0);
  return d;
}

const restaurantListInclude = {
  subscription: true,
  _count: { select: { users: true, tables: true } },
} satisfies Prisma.RestaurantInclude;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  async stats() {
    const [active, suspended, pendingPayments, trial, paid] = await Promise.all([
      this.prisma.restaurant.count({ where: { status: 'ACTIVE' } }),
      this.prisma.restaurant.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.subscriptionPayment.count({ where: { status: 'PENDING' } }),
      this.prisma.subscription.count({ where: { status: 'TRIAL' } }),
      this.prisma.subscription.count({ where: { status: 'ACTIVE' } }),
    ]);
    return { restaurants: { active, suspended, total: active + suspended }, subscriptions: { trial, paid }, pendingPayments };
  }

  listRestaurants(search?: string, status?: 'ACTIVE' | 'SUSPENDED') {
    const where: Prisma.RestaurantWhereInput = {};
    if (status) where.status = status;
    if (search?.trim()) {
      const q = search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { slug: { contains: q, mode: 'insensitive' } },
      ];
    }
    return this.prisma.restaurant.findMany({
      where,
      include: restaurantListInclude,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async getRestaurant(id: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id },
      include: {
        ...restaurantListInclude,
        users: {
          where: { role: 'OWNER' },
          select: { id: true, name: true, email: true, isActive: true, lastLoginAt: true },
        },
        subscriptionPayments: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!restaurant) throw new NotFoundException({ message: 'Restaurant not found.' });
    return restaurant;
  }

  async createRestaurant(input: CreateRestaurantInput, actorId: string) {
    const [slugTaken, emailTaken] = await Promise.all([
      this.prisma.restaurant.findUnique({ where: { slug: input.slug }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { email: input.owner.email }, select: { id: true } }),
    ]);
    if (slugTaken) throw new ConflictException({ code: 'SLUG_TAKEN', message: 'That restaurant URL is already taken.' });
    if (emailTaken) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'That email is already in use.' });

    const passwordHash = await hashPassword(input.owner.password);
    const trialEndsAt = input.trialDays > 0 ? new Date(Date.now() + input.trialDays * 86_400_000) : null;

    const restaurant = await this.prisma.$transaction(async (tx) => {
      const r = await tx.restaurant.create({
        data: { name: input.name, slug: input.slug, phone: input.phone, address: input.address },
      });
      await tx.subscription.create({
        data: {
          restaurantId: r.id,
          plan: input.plan,
          status: trialEndsAt ? 'TRIAL' : 'EXPIRED',
          trialEndsAt,
        },
      });
      await tx.user.create({
        data: {
          restaurantId: r.id,
          email: input.owner.email,
          name: input.owner.name,
          passwordHash,
          role: 'OWNER',
        },
      });
      return tx.restaurant.findUniqueOrThrow({ where: { id: r.id }, include: restaurantListInclude });
    });

    await this.audit.log({
      restaurantId: restaurant.id,
      actorId,
      action: 'restaurant.created',
      entity: 'restaurant',
      entityId: restaurant.id,
      meta: { slug: restaurant.slug, plan: input.plan },
    });
    return restaurant;
  }

  async setStatus(id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | undefined, actorId: string) {
    const existing = await this.prisma.restaurant.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!existing) throw new NotFoundException({ message: 'Restaurant not found.' });

    const updated = await this.prisma.restaurant.update({ where: { id }, data: { status }, include: restaurantListInclude });
    if (status === 'SUSPENDED' && existing.status !== 'SUSPENDED') {
      const users = await this.prisma.user.findMany({ where: { restaurantId: id }, select: { id: true } });
      await this.auth.revokeAllForUsers(users.map((u) => u.id));
    }
    await this.audit.log({
      restaurantId: id,
      actorId,
      action: status === 'SUSPENDED' ? 'restaurant.suspended' : 'restaurant.activated',
      entity: 'restaurant',
      entityId: id,
      meta: reason ? { reason } : undefined,
    });
    return updated;
  }

  listSubscriptionPayments(status?: 'PENDING' | 'APPROVED' | 'REJECTED') {
    return this.prisma.subscriptionPayment.findMany({
      where: status ? { status } : undefined,
      include: { restaurant: { select: { id: true, name: true, slug: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async reviewSubscriptionPayment(id: string, input: ReviewSubscriptionPaymentInput, actorId: string) {
    const payment = await this.prisma.subscriptionPayment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException({ message: 'Payment not found.' });

    const result = await this.prisma.$transaction(async (tx) => {
      // Guarded transition: a payment can only be reviewed once, even with concurrent clicks.
      const claimed = await tx.subscriptionPayment.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          note: input.note,
          reviewedById: actorId,
          reviewedAt: new Date(),
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'This payment has already been reviewed.' });
      }

      if (input.decision === 'APPROVE') {
        const sub = await tx.subscription.findUnique({ where: { restaurantId: payment.restaurantId } });
        const now = new Date();
        const base = sub?.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
        const currentPeriodEnd = addMonths(base, payment.months);
        await tx.subscription.upsert({
          where: { restaurantId: payment.restaurantId },
          create: { restaurantId: payment.restaurantId, plan: payment.plan, status: 'ACTIVE', currentPeriodEnd },
          update: { plan: payment.plan, status: 'ACTIVE', currentPeriodEnd },
        });
      }
      return tx.subscriptionPayment.findUniqueOrThrow({
        where: { id },
        include: { restaurant: { select: { id: true, name: true, slug: true, subscription: true } } },
      });
    });

    await this.audit.log({
      restaurantId: payment.restaurantId,
      actorId,
      action: input.decision === 'APPROVE' ? 'subscription.payment_approved' : 'subscription.payment_rejected',
      entity: 'subscription_payment',
      entityId: id,
      meta: { months: payment.months, amount: payment.amount, plan: payment.plan },
    });
    return result;
  }
}
