import type { IssuedOfferDto, PaymentDto, PaymentInfoDto, PendingPaymentDto } from './billing';
import type { OrderStatus } from './ordering';

export interface ModifierDto {
  id: string;
  name: string;
  priceDelta: number;
  isAvailable: boolean;
}

export interface ModifierGroupDto {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  modifiers: ModifierDto[];
}

export interface MenuItemDto {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isFeatured: boolean;
  isAvailable: boolean;
  sortOrder: number;
  modifierGroups: ModifierGroupDto[];
}

export interface CategoryDto {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  items: MenuItemDto[];
}

export interface TableDto {
  id: string;
  label: string;
  seats: number;
  qrToken: string;
  status: 'AVAILABLE' | 'OCCUPIED' | 'NEEDS_ASSISTANCE';
  isActive: boolean;
}

export interface PublicBranding {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  currency: string;
}

/** What a customer sees after scanning a table QR. */
export interface PublicTableMenu {
  restaurant: PublicBranding;
  table: { id: string; label: string };
  categories: CategoryDto[];
  featured: MenuItemDto[];
}

export interface OrderLineDto {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  modifiers: { id: string; name: string; priceDelta: number }[];
  notes: string | null;
}

export interface OrderDto {
  id: string;
  number: number;
  status: OrderStatus;
  source: 'CUSTOMER' | 'STAFF';
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  table: { id: string; label: string };
  items: OrderLineDto[];
  total: number;
}

export interface BillDto {
  id: string;
  status: 'OPEN' | 'PAYMENT_REQUESTED' | 'PAID' | 'VOID';
  subtotal: number;
  discount: number;
  total: number;
}

export interface CustomerSessionDto {
  sessionId: string;
  status: 'OPEN' | 'CLOSED';
  table: { id: string; label: string; status: TableDto['status'] };
  bill: BillDto | null;
  orders: OrderDto[];
  /** Latest payment attempt that hasn't failed (pending or confirmed). */
  payment: PaymentDto | null;
  /** Loyalty offer earned on this visit (digital payments). */
  offer: IssuedOfferDto | null;
  reviewed: boolean;
  paymentInfo: PaymentInfoDto;
}

export interface JoinSessionResponse {
  token: string;
  session: CustomerSessionDto;
}

export interface WaiterTableDto extends TableDto {
  session: {
    id: string;
    openedAt: string;
    bill: BillDto | null;
    counts: Record<OrderStatus, number>;
  } | null;
}

export interface WaiterBoardDto {
  tables: WaiterTableDto[];
  readyOrders: OrderDto[];
  pendingPayments: PendingPaymentDto[];
}
