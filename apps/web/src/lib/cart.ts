import type { MenuItemDto } from '@rs/shared';

export interface CartLine {
  key: string; // item + options + notes, so identical picks merge
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  modifierIds: string[];
  modifierNames: string[];
  notes?: string;
}

export function lineKey(menuItemId: string, modifierIds: string[], notes?: string): string {
  return `${menuItemId}|${[...modifierIds].sort().join(',')}|${notes ?? ''}`;
}

export function unitPriceFor(item: MenuItemDto, modifierIds: string[]): number {
  const deltas = item.modifierGroups.flatMap((g) => g.modifiers).filter((m) => modifierIds.includes(m.id));
  return item.price + deltas.reduce((s, m) => s + m.priceDelta, 0);
}

export function addToCart(cart: CartLine[], item: MenuItemDto, modifierIds: string[], quantity: number, notes?: string): CartLine[] {
  const key = lineKey(item.id, modifierIds, notes);
  const existing = cart.find((l) => l.key === key);
  if (existing) {
    return cart.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, l.quantity + quantity) } : l));
  }
  const names = item.modifierGroups.flatMap((g) => g.modifiers).filter((m) => modifierIds.includes(m.id)).map((m) => m.name);
  return [
    ...cart,
    { key, menuItemId: item.id, name: item.name, unitPrice: unitPriceFor(item, modifierIds), quantity, modifierIds, modifierNames: names, notes },
  ];
}

export function setQuantity(cart: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return cart.filter((l) => l.key !== key);
  return cart.map((l) => (l.key === key ? { ...l, quantity: Math.min(50, quantity) } : l));
}

export function cartTotal(cart: CartLine[]): number {
  return cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
}

export function cartCount(cart: CartLine[]): number {
  return cart.reduce((s, l) => s + l.quantity, 0);
}

export function toOrderPayload(cart: CartLine[], idempotencyKey: string, notes?: string) {
  return {
    idempotencyKey,
    notes: notes?.trim() || undefined,
    items: cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, modifierIds: l.modifierIds, notes: l.notes })),
  };
}

export function newKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // RFC4122 v4 fallback for older browsers.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
