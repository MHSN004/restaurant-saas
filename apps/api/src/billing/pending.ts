import type { PendingPaymentDto } from '@rs/shared';
import type { PrismaService } from '../prisma/prisma.service';

/** Payments waiting for staff (cash to collect, digital to verify). Shared by billing + waiter board. */
export async function listPendingPayments(prisma: PrismaService, restaurantId: string): Promise<PendingPaymentDto[]> {
  const rows = await prisma.tenant(restaurantId).payment.findMany({
    where: { restaurantId, status: 'PENDING' },
    include: { bill: { select: { total: true, sessionId: true, table: { select: { id: true, label: true } } } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((p) => ({
    id: p.id,
    method: p.method,
    provider: p.provider,
    amount: p.amount,
    status: p.status,
    reference: p.reference,
    createdAt: p.createdAt.toISOString(),
    confirmedAt: null,
    tableId: p.bill.table.id,
    tableLabel: p.bill.table.label,
    sessionId: p.bill.sessionId,
    billTotal: p.bill.total,
  }));
}
