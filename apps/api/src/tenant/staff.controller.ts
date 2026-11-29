import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  Roles as R,
  createStaffSchema,
  updateStaffSchema,
  type CreateStaffInput,
  type UpdateStaffInput,
} from '@rs/shared';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { hashPassword } from '../auth/password';
import { tenantId } from './tenant.util';

const staffSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Controller('staff')
@Roles(R.OWNER, R.MANAGER)
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    return this.prisma.tenant(rid).user.findMany({
      where: { restaurantId: rid },
      select: staffSelect,
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
  }

  @Post()
  async create(@Body(new ZodPipe(createStaffSchema)) body: CreateStaffInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    if (user.role === R.MANAGER && body.role === R.MANAGER) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only the owner can add managers.' });
    }
    // Email is globally unique; check with the system client so we can give a clear message.
    const taken = await this.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (taken) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'That email is already in use.' });

    const created = await this.prisma.tenant(rid).user.create({
      data: {
        restaurantId: rid,
        name: body.name,
        email: body.email,
        role: body.role,
        passwordHash: await hashPassword(body.password),
      },
      select: staffSelect,
    });
    await this.audit.log({
      restaurantId: rid,
      actorId: user.id,
      action: 'staff.created',
      entity: 'user',
      entityId: created.id,
      meta: { role: created.role },
    });
    return created;
  }

  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateStaffSchema)) body: UpdateStaffInput,
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    const target = await db.user.findFirst({ where: { id, restaurantId: rid }, select: { id: true, role: true } });
    if (!target) throw new NotFoundException({ message: 'Staff member not found.' });

    if (target.role === R.OWNER) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'The owner account cannot be changed here.' });
    }
    if (user.role === R.MANAGER && (target.role === R.MANAGER || body.role === R.MANAGER)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only the owner can change managers.' });
    }
    if (target.id === user.id && body.isActive === false) {
      throw new BadRequestException({ code: 'SELF_DEACTIVATE', message: 'You cannot deactivate your own account.' });
    }

    const { password, ...rest } = body;
    const updated = await db.user.update({
      where: { id },
      data: { ...rest, ...(password ? { passwordHash: await hashPassword(password) } : {}) },
      select: staffSelect,
    });

    // Changing role, password or deactivating ends existing sessions.
    if (body.isActive === false || body.role !== undefined || password) {
      await this.auth.revokeAllForUsers([id]);
    }
    await this.audit.log({
      restaurantId: rid,
      actorId: user.id,
      action: 'staff.updated',
      entity: 'user',
      entityId: id,
      meta: { fields: Object.keys(body).filter((k) => k !== 'password'), passwordReset: !!password },
    });
    return updated;
  }
}
