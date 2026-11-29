import { Body, ConflictException, Controller, Get, Post } from '@nestjs/common';
import {
  Roles as R,
  rupeesToPaisa,
  submitSubscriptionPaymentSchema,
  type SubmitSubscriptionPaymentInput,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { tenantId } from './tenant.util';

@Controller('subscription')
@Roles(R.OWNER)
export class SubscriptionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async current(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const [subscription, payments] = await Promise.all([
      db.subscription.findUnique({ where: { restaurantId: rid } }),
      db.subscriptionPayment.findMany({ where: { restaurantId: rid }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    return { subscription, payments };
  }

  @Post('payments')
  async submit(
    @Body(new ZodPipe(submitSubscriptionPaymentSchema)) body: SubmitSubscriptionPaymentInput,
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const duplicate = await db.subscriptionPayment.findFirst({
      where: { restaurantId: rid, reference: body.reference },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException({
        code: 'DUPLICATE_REFERENCE',
        message: 'A payment with this transaction ID was already submitted.',
      });
    }
    const payment = await db.subscriptionPayment.create({
      data: {
        restaurantId: rid,
        plan: body.plan,
        months: body.months,
        amount: rupeesToPaisa(body.amountRupees),
        method: body.method,
        reference: body.reference,
        submittedById: user.id,
      },
    });
    await this.audit.log({
      restaurantId: rid,
      actorId: user.id,
      action: 'subscription.payment_submitted',
      entity: 'subscription_payment',
      entityId: payment.id,
      meta: { months: body.months, amount: payment.amount },
    });
    return payment;
  }
}
