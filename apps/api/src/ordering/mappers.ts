import { Prisma } from '@prisma/client';
import type { BillDto, CategoryDto, IssuedOfferDto, MenuItemDto, OrderDto, OrderStatus } from '@rs/shared';

export const menuItemInclude = {
  modifierGroups: {
    orderBy: { sortOrder: 'asc' },
    include: { modifiers: { orderBy: { name: 'asc' } } },
  },
} satisfies Prisma.MenuItemInclude;

type MenuItemRow = Prisma.MenuItemGetPayload<{ include: typeof menuItemInclude }>;

export function toMenuItemDto(i: MenuItemRow): MenuItemDto {
  return {
    id: i.id,
    categoryId: i.categoryId,
    name: i.name,
    description: i.description,
    price: i.price,
    imageUrl: i.imageUrl,
    isFeatured: i.isFeatured,
    isAvailable: i.isAvailable,
    sortOrder: i.sortOrder,
    modifierGroups: i.modifierGroups.map((g) => ({
      id: g.id,
      name: g.name,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      sortOrder: g.sortOrder,
      modifiers: g.modifiers.map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta, isAvailable: m.isAvailable })),
    })),
  };
}

type CategoryRow = Prisma.MenuCategoryGetPayload<{ include: { items: { include: typeof menuItemInclude } } }>;

export function toCategoryDto(c: CategoryRow): CategoryDto {
  return { id: c.id, name: c.name, sortOrder: c.sortOrder, isActive: c.isActive, items: c.items.map(toMenuItemDto) };
}

export const orderInclude = {
  items: { orderBy: { position: 'asc' } },
  table: { select: { id: true, label: true } },
} satisfies Prisma.OrderInclude;

type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

interface StoredModifier {
  id: string;
  name: string;
  priceDelta: number;
}

export function toOrderDto(o: OrderRow): OrderDto {
  return {
    id: o.id,
    number: o.number,
    status: o.status as OrderStatus,
    source: o.source,
    notes: o.notes,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    table: o.table,
    items: o.items.map((it) => ({
      id: it.id,
      name: it.nameSnapshot,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
      modifiers: (Array.isArray(it.modifiers) ? (it.modifiers as unknown as StoredModifier[]) : []).map((m) => ({
        id: m.id,
        name: m.name,
        priceDelta: m.priceDelta,
      })),
      notes: it.notes,
    })),
    total: o.items.reduce((sum, it) => sum + it.lineTotal, 0),
  };
}

export function toBillDto(b: { id: string; status: BillDto['status']; subtotal: number; discount: number; total: number } | null): BillDto | null {
  if (!b) return null;
  return { id: b.id, status: b.status, subtotal: b.subtotal, discount: b.discount, total: b.total };
}

export function toIssuedOffer(issue: {
  code: string;
  expiresAt: Date;
  redeemedAt: Date | null;
  offer: { title: string; description: string | null; discountType: 'PERCENT' | 'FLAT'; discountValue: number };
}): IssuedOfferDto {
  const status = issue.redeemedAt ? 'REDEEMED' : issue.expiresAt.getTime() < Date.now() ? 'EXPIRED' : 'VALID';
  return {
    code: issue.code,
    title: issue.offer.title,
    description: issue.offer.description,
    discountType: issue.offer.discountType,
    discountValue: issue.offer.discountValue,
    expiresAt: issue.expiresAt.toISOString(),
    status,
  };
}
