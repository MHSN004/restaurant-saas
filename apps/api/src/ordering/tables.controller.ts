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
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  REALTIME_EVENTS,
  Roles as R,
  bulkTablesSchema,
  tableSchema,
  updateTableSchema,
  type TableInput,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { tenantId } from '../tenant/tenant.util';

/** Unguessable QR token (~128 bits). Rotating it invalidates printed QR codes for that table. */
export function newQrToken(): string {
  return randomBytes(16).toString('base64url');
}

const tableSelect = { id: true, label: true, seats: true, qrToken: true, status: true, isActive: true } as const;

@Controller('tables')
export class TablesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles(R.OWNER, R.MANAGER, R.WAITER)
  list(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    return this.prisma.tenant(rid).diningTable.findMany({
      where: { restaurantId: rid },
      select: tableSelect,
      orderBy: { label: 'asc' },
    });
  }

  @Post()
  @Roles(R.OWNER, R.MANAGER)
  async create(@Body(new ZodPipe(tableSchema)) body: TableInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const created = await this.prisma.tenant(rid).diningTable.create({
      data: { ...body, restaurantId: rid, qrToken: newQrToken() },
      select: tableSelect,
    });
    this.realtime.toStaff(rid, REALTIME_EVENTS.TABLE_UPDATED, { tableId: created.id });
    return created;
  }

  /** Create T1..T20 in one go; existing labels are skipped. */
  @Post('bulk')
  @Roles(R.OWNER, R.MANAGER)
  async bulk(@Body(new ZodPipe(bulkTablesSchema)) body: z.infer<typeof bulkTablesSchema>, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const data = [];
    for (let n = body.from; n <= body.to; n++) {
      data.push({ restaurantId: rid, label: `${body.prefix}${n}`, seats: body.seats, qrToken: newQrToken() });
    }
    const res = await this.prisma.tenant(rid).diningTable.createMany({ data, skipDuplicates: true });
    this.realtime.toStaff(rid, REALTIME_EVENTS.TABLE_UPDATED, {});
    return { created: res.count, skipped: data.length - res.count };
  }

  @Patch(':id')
  @Roles(R.OWNER, R.MANAGER)
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateTableSchema)) body: { label?: string; seats?: number; isActive?: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    await this.ensure(rid, id);
    if (body.isActive === false) await this.assertNoOpenSession(rid, id, 'deactivate');
    const updated = await db.diningTable.update({ where: { id }, data: body, select: tableSelect });
    this.realtime.toStaff(rid, REALTIME_EVENTS.TABLE_UPDATED, { tableId: id });
    return updated;
  }

  @Post(':id/rotate-qr')
  @Roles(R.OWNER, R.MANAGER)
  async rotate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    await this.ensure(rid, id);
    const updated = await this.prisma.tenant(rid).diningTable.update({
      where: { id },
      data: { qrToken: newQrToken() },
      select: tableSelect,
    });
    await this.audit.log({ restaurantId: rid, actorId: user.id, action: 'table.qr_rotated', entity: 'dining_table', entityId: id });
    return updated;
  }

  @Delete(':id')
  @Roles(R.OWNER, R.MANAGER)
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    await this.ensure(rid, id);
    const history = await db.tableSession.count({ where: { tableId: id } });
    if (history > 0) {
      throw new ConflictException({
        code: 'TABLE_HAS_HISTORY',
        message: 'This table has order history. Deactivate it instead of deleting.',
      });
    }
    await db.diningTable.delete({ where: { id } });
    this.realtime.toStaff(rid, REALTIME_EVENTS.TABLE_UPDATED, { tableId: id });
  }

  private async ensure(rid: string, id: string) {
    const t = await this.prisma.tenant(rid).diningTable.findFirst({ where: { id, restaurantId: rid }, select: { id: true } });
    if (!t) throw new NotFoundException({ code: 'TABLE_NOT_FOUND', message: 'Table not found.' });
  }

  private async assertNoOpenSession(rid: string, id: string, verb: string) {
    const open = await this.prisma.tenant(rid).tableSession.count({ where: { tableId: id, status: 'OPEN' } });
    if (open > 0) {
      throw new ConflictException({ code: 'TABLE_IN_USE', message: `Guests are seated at this table. Close it before you ${verb} it.` });
    }
  }
}
