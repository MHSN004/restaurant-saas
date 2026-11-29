import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  Roles as R,
  dateRangeSchema,
  expenseSchema,
  updateExpenseSchema,
  type ActivityDto,
  type DateRange,
  type ExpenseDto,
  type ExpenseInput,
  type FinanceSummaryDto,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { tenantId } from '../tenant/tenant.util';
import { addDays, eachDay, localDay, localMidnightUtc } from './time';

const toDateOnly = (iso: string) => new Date(`${iso}T00:00:00Z`);

function toExpenseDto(e: { id: string; category: string; description: string | null; amount: number; spentOn: Date; createdAt: Date }): ExpenseDto {
  return {
    id: e.id,
    category: e.category,
    description: e.description,
    amount: e.amount,
    spentOn: e.spentOn.toISOString().slice(0, 10),
    createdAt: e.createdAt.toISOString(),
  };
}

@Controller()
export class FinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async timezone(rid: string): Promise<string> {
    const r = await this.prisma.tenant(rid).restaurant.findUniqueOrThrow({ where: { id: rid }, select: { timezone: true } });
    return r.timezone || 'Asia/Karachi';
  }

  // ─────────────── Expenses (owner) ───────────────

  @Get('expenses')
  @Roles(R.OWNER)
  async listExpenses(@CurrentUser() user: AuthUser, @Query(new ZodPipe(dateRangeSchema)) q: DateRange) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const [rows, used] = await Promise.all([
      db.expense.findMany({
        where: { restaurantId: rid, spentOn: { gte: toDateOnly(q.from), lte: toDateOnly(q.to) }, ...(q.category ? { category: q.category } : {}) },
        orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }],
        take: 1000,
      }),
      db.expense.findMany({ where: { restaurantId: rid }, distinct: ['category'], select: { category: true } }),
    ]);
    const categories = [...new Set([...DEFAULT_EXPENSE_CATEGORIES, ...used.map((u) => u.category)])];
    return { expenses: rows.map(toExpenseDto), total: rows.reduce((s, e) => s + e.amount, 0), categories };
  }

  @Post('expenses')
  @Roles(R.OWNER)
  async createExpense(@Body(new ZodPipe(expenseSchema)) body: ExpenseInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const e = await this.prisma.tenant(rid).expense.create({
      data: { restaurantId: rid, category: body.category, description: body.description ?? null, amount: body.amount, spentOn: toDateOnly(body.spentOn), createdById: user.id },
    });
    await this.audit.log({ restaurantId: rid, actorId: user.id, action: 'expense.created', entity: 'expense', entityId: e.id, meta: { amount: e.amount, category: e.category } });
    return toExpenseDto(e);
  }

  @Patch('expenses/:id')
  @Roles(R.OWNER)
  async updateExpense(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateExpenseSchema)) body: Partial<ExpenseInput>,
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const found = await db.expense.findFirst({ where: { id, restaurantId: rid }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'EXPENSE_NOT_FOUND', message: 'Expense not found.' });
    const { spentOn, ...rest } = body;
    const e = await db.expense.update({ where: { id }, data: { ...rest, ...(spentOn ? { spentOn: toDateOnly(spentOn) } : {}) } });
    await this.audit.log({ restaurantId: rid, actorId: user.id, action: 'expense.updated', entity: 'expense', entityId: id, meta: { fields: Object.keys(body) } });
    return toExpenseDto(e);
  }

  @Delete('expenses/:id')
  @Roles(R.OWNER)
  @HttpCode(204)
  async deleteExpense(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const found = await db.expense.findFirst({ where: { id, restaurantId: rid } });
    if (!found) throw new NotFoundException({ code: 'EXPENSE_NOT_FOUND', message: 'Expense not found.' });
    await db.expense.delete({ where: { id } });
    await this.audit.log({ restaurantId: rid, actorId: user.id, action: 'expense.deleted', entity: 'expense', entityId: id, meta: { amount: found.amount, category: found.category } });
  }

  // ─────────────── Financial summary (owner) ───────────────

  @Get('finance/summary')
  @Roles(R.OWNER)
  async summary(@CurrentUser() user: AuthUser, @Query(new ZodPipe(dateRangeSchema)) q: DateRange): Promise<FinanceSummaryDto> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const tz = await this.timezone(rid);
    const start = localMidnightUtc(q.from, tz);
    const end = localMidnightUtc(addDays(q.to, 1), tz);

    const [payments, bills, expenses] = await Promise.all([
      db.payment.findMany({
        where: { restaurantId: rid, status: 'CONFIRMED', confirmedAt: { gte: start, lt: end } },
        select: { amount: true, method: true, confirmedAt: true },
      }),
      db.bill.findMany({ where: { restaurantId: rid, status: 'PAID', paidAt: { gte: start, lt: end } }, select: { discount: true } }),
      db.expense.findMany({
        where: { restaurantId: rid, spentOn: { gte: toDateOnly(q.from), lte: toDateOnly(q.to) } },
        select: { amount: true, category: true, spentOn: true },
      }),
    ]);

    const revenue = payments.reduce((s, p) => s + p.amount, 0);
    const cashRevenue = payments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amount, 0);
    const expenseTotal = expenses.reduce((s, e) => s + e.amount, 0);
    const byCategory = new Map<string, number>();
    expenses.forEach((e) => byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount));

    const days = new Map(eachDay(q.from, q.to).map((d) => [d, { date: d, revenue: 0, expenses: 0 }]));
    payments.forEach((p) => {
      const row = days.get(localDay(p.confirmedAt!, tz));
      if (row) row.revenue += p.amount;
    });
    expenses.forEach((e) => {
      const row = days.get(e.spentOn.toISOString().slice(0, 10));
      if (row) row.expenses += e.amount;
    });

    return {
      from: q.from,
      to: q.to,
      revenue,
      cashRevenue,
      digitalRevenue: revenue - cashRevenue,
      discounts: bills.reduce((s, b) => s + b.discount, 0),
      bills: bills.length,
      averageBill: bills.length ? Math.round(revenue / bills.length) : 0,
      expenses: expenseTotal,
      netProfit: revenue - expenseTotal,
      expensesByCategory: [...byCategory.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
      daily: [...days.values()],
    };
  }

  // ─────────────── Daily activity (manager + owner) ───────────────

  @Get('activity')
  @Roles(R.OWNER, R.MANAGER)
  async activity(
    @CurrentUser() user: AuthUser,
    @Query(new ZodPipe(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }))) q: { date?: string },
  ): Promise<ActivityDto> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const tz = await this.timezone(rid);
    const date = q.date ?? localDay(new Date(), tz);
    const start = localMidnightUtc(date, tz);
    const end = localMidnightUtc(addDays(date, 1), tz);
    const inDay = { gte: start, lt: end };

    const [byStatus, openTables, totalTables, paymentsConfirmed, pendingPayments, prepped, top, reviewCount, lowReviews, feed] = await Promise.all([
      db.order.groupBy({ by: ['status'], where: { restaurantId: rid, createdAt: inDay }, _count: { _all: true } }),
      db.tableSession.count({ where: { restaurantId: rid, status: 'OPEN' } }),
      db.diningTable.count({ where: { restaurantId: rid, isActive: true } }),
      db.payment.count({ where: { restaurantId: rid, status: 'CONFIRMED', confirmedAt: inDay } }),
      db.payment.count({ where: { restaurantId: rid, status: 'PENDING' } }),
      db.order.findMany({ where: { restaurantId: rid, readyAt: inDay }, select: { createdAt: true, readyAt: true } }),
      db.orderItem.groupBy({
        by: ['nameSnapshot'],
        where: { restaurantId: rid, order: { createdAt: inDay, status: { not: 'CANCELLED' } } },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 5,
      }),
      db.review.count({ where: { restaurantId: rid, createdAt: inDay } }),
      db.review.count({ where: { restaurantId: rid, createdAt: inDay, OR: [{ foodRating: { lte: 2 } }, { serviceRating: { lte: 2 } }] } }),
      db.auditLog.findMany({ where: { restaurantId: rid }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);

    const count = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    const actorIds = [...new Set(feed.map((f) => f.actorId).filter((x): x is string => !!x))];
    const actors = actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const actorName = new Map(actors.map((a) => [a.id, a.name]));
    const prepMins = prepped.map((o) => (o.readyAt!.getTime() - o.createdAt.getTime()) / 60_000);

    return {
      date,
      orders: {
        total: byStatus.reduce((s, b) => s + b._count._all, 0),
        new: count('NEW'),
        preparing: count('PREPARING'),
        ready: count('READY'),
        served: count('SERVED'),
        cancelled: count('CANCELLED'),
      },
      openTables,
      totalTables,
      paymentsConfirmed,
      pendingPayments,
      avgPrepMinutes: prepMins.length ? Math.round((prepMins.reduce((a, b) => a + b, 0) / prepMins.length) * 10) / 10 : null,
      topItems: top.map((t) => ({ name: t.nameSnapshot, quantity: t._sum.quantity ?? 0 })),
      reviews: { count: reviewCount, low: lowReviews },
      feed: feed.map((f) => ({
        id: f.id,
        action: f.action,
        actor: f.actorId ? (actorName.get(f.actorId) ?? null) : null,
        createdAt: f.createdAt.toISOString(),
        // Managers see the activity, never money amounts.
        meta: user.role === R.OWNER ? f.meta : null,
      })),
    };
  }
}
