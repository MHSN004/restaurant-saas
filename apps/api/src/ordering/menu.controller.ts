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
import type { Prisma } from '@prisma/client';
import {
  REALTIME_EVENTS,
  Roles as R,
  categorySchema,
  menuItemSchema,
  updateCategorySchema,
  updateMenuItemSchema,
  type CategoryDto,
  type CategoryInput,
  type MenuItemDto,
  type MenuItemInput,
  type ModifierGroupInput,
  type UpdateMenuItemInput,
} from '@rs/shared';
import { z } from 'zod';
import { CurrentUser, Roles } from '../common/decorators';
import type { AuthUser } from '../common/auth-user';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { tenantId } from '../tenant/tenant.util';
import { menuItemInclude, toCategoryDto, toMenuItemDto } from './mappers';

function groupsCreate(restaurantId: string, groups: ModifierGroupInput[]) {
  return groups.map((g, index) => ({
    restaurantId,
    name: g.name,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    sortOrder: index,
    modifiers: {
      create: g.modifiers.map((m) => ({
        restaurantId,
        name: m.name,
        priceDelta: m.priceDelta,
        isAvailable: m.isAvailable,
      })),
    },
  }));
}

@Controller('menu')
export class MenuController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Full menu incl. hidden/unavailable items, for staff. */
  @Get()
  @Roles(R.OWNER, R.MANAGER, R.WAITER, R.KITCHEN)
  async list(@CurrentUser() user: AuthUser): Promise<CategoryDto[]> {
    const rid = tenantId(user);
    const rows = await this.prisma.tenant(rid).menuCategory.findMany({
      where: { restaurantId: rid },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { items: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: menuItemInclude } },
    });
    return rows.map(toCategoryDto);
  }

  // ── Categories ──

  @Post('categories')
  @Roles(R.OWNER, R.MANAGER)
  async createCategory(@Body(new ZodPipe(categorySchema)) body: CategoryInput, @CurrentUser() user: AuthUser) {
    const rid = tenantId(user);
    const created = await this.prisma.tenant(rid).menuCategory.create({ data: { ...body, restaurantId: rid } });
    this.changed(rid);
    return created;
  }

  @Patch('categories/:id')
  @Roles(R.OWNER, R.MANAGER)
  async updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateCategorySchema)) body: Partial<CategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    await this.ensureCategory(rid, id);
    const updated = await db.menuCategory.update({ where: { id }, data: body });
    this.changed(rid);
    return updated;
  }

  @Delete('categories/:id')
  @Roles(R.OWNER, R.MANAGER)
  @HttpCode(204)
  async deleteCategory(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    await this.ensureCategory(rid, id);
    const itemCount = await db.menuItem.count({ where: { categoryId: id } });
    if (itemCount > 0) {
      throw new ConflictException({
        code: 'CATEGORY_NOT_EMPTY',
        message: 'Move or delete the items in this category first, or hide the category instead.',
      });
    }
    await db.menuCategory.delete({ where: { id } });
    this.changed(rid);
  }

  // ── Items ──

  @Post('items')
  @Roles(R.OWNER, R.MANAGER)
  async createItem(@Body(new ZodPipe(menuItemSchema)) body: MenuItemInput, @CurrentUser() user: AuthUser): Promise<MenuItemDto> {
    const rid = tenantId(user);
    await this.ensureCategory(rid, body.categoryId);
    const { modifierGroups, ...data } = body;
    const created = await this.prisma.tenant(rid).menuItem.create({
      data: { ...data, restaurantId: rid, modifierGroups: { create: groupsCreate(rid, modifierGroups) } },
      include: menuItemInclude,
    });
    this.changed(rid);
    return toMenuItemDto(created);
  }

  @Patch('items/:id')
  @Roles(R.OWNER, R.MANAGER)
  async updateItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateMenuItemSchema)) body: UpdateMenuItemInput,
    @CurrentUser() user: AuthUser,
  ): Promise<MenuItemDto> {
    const rid = tenantId(user);
    await this.ensureItem(rid, id);
    if (body.categoryId) await this.ensureCategory(rid, body.categoryId);
    const { modifierGroups, ...data } = body;
    const update: Prisma.MenuItemUncheckedUpdateInput = { ...data };
    if (modifierGroups) {
      // Past orders keep their own snapshot of option names/prices, so replacing groups is safe.
      update.modifierGroups = { deleteMany: {}, create: groupsCreate(rid, modifierGroups) };
    }
    const updated = await this.prisma.tenant(rid).menuItem.update({ where: { id }, data: update, include: menuItemInclude });
    this.changed(rid);
    return toMenuItemDto(updated);
  }

  /** Quick toggle for kitchen/waiters when something runs out ("86"). */
  @Patch('items/:id/availability')
  @Roles(R.OWNER, R.MANAGER, R.KITCHEN)
  async setAvailability(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ isAvailable: z.boolean() }))) body: { isAvailable: boolean },
    @CurrentUser() user: AuthUser,
  ): Promise<MenuItemDto> {
    const rid = tenantId(user);
    await this.ensureItem(rid, id);
    const updated = await this.prisma.tenant(rid).menuItem.update({
      where: { id },
      data: { isAvailable: body.isAvailable },
      include: menuItemInclude,
    });
    this.changed(rid);
    return toMenuItemDto(updated);
  }

  @Delete('items/:id')
  @Roles(R.OWNER, R.MANAGER)
  @HttpCode(204)
  async deleteItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const rid = tenantId(user);
    const db = this.prisma.tenant(rid);
    await this.ensureItem(rid, id);
    const ordered = await db.orderItem.count({ where: { menuItemId: id } });
    if (ordered > 0) {
      throw new ConflictException({
        code: 'ITEM_HAS_ORDERS',
        message: 'This item appears on past orders, so it can’t be deleted. Mark it unavailable instead.',
      });
    }
    await db.menuItem.delete({ where: { id } });
    this.changed(rid);
  }

  private async ensureCategory(rid: string, id: string) {
    const found = await this.prisma.tenant(rid).menuCategory.findFirst({ where: { id, restaurantId: rid }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
  }

  private async ensureItem(rid: string, id: string) {
    const found = await this.prisma.tenant(rid).menuItem.findFirst({ where: { id, restaurantId: rid }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Menu item not found.' });
  }

  private changed(rid: string) {
    this.realtime.toStaff(rid, REALTIME_EVENTS.MENU_UPDATED, {});
  }
}
