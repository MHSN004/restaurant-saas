export const Roles = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  OWNER: 'OWNER',
  MANAGER: 'MANAGER',
  WAITER: 'WAITER',
  KITCHEN: 'KITCHEN',
} as const;

export type Role = (typeof Roles)[keyof typeof Roles];

export const STAFF_ROLES = [Roles.MANAGER, Roles.WAITER, Roles.KITCHEN] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  OWNER: 'Owner',
  MANAGER: 'Manager',
  WAITER: 'Waiter',
  KITCHEN: 'Kitchen',
};

/** Fine-grained permissions. Guards check roles; this map documents and drives UI visibility. */
export type Permission =
  | 'platform.manage'
  | 'restaurant.view'
  | 'restaurant.branding'
  | 'staff.manage'
  | 'staff.manage_managers'
  | 'subscription.manage'
  | 'menu.manage'
  | 'orders.kitchen'
  | 'orders.serve'
  | 'bills.settle_cash'
  | 'reviews.view'
  | 'finance.view'
  | 'expenses.manage';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: ['platform.manage'],
  OWNER: [
    'restaurant.view',
    'restaurant.branding',
    'staff.manage',
    'staff.manage_managers',
    'subscription.manage',
    'menu.manage',
    'orders.kitchen',
    'orders.serve',
    'bills.settle_cash',
    'reviews.view',
    'finance.view',
    'expenses.manage',
  ],
  MANAGER: [
    'restaurant.view',
    'restaurant.branding',
    'staff.manage',
    'menu.manage',
    'orders.kitchen',
    'orders.serve',
    'bills.settle_cash',
    'reviews.view',
  ],
  WAITER: ['restaurant.view', 'orders.serve', 'bills.settle_cash'],
  KITCHEN: ['restaurant.view', 'orders.kitchen'],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Where each role lands after sign-in. */
export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: '/admin',
  OWNER: '/dashboard',
  MANAGER: '/dashboard',
  WAITER: '/dashboard',
  KITCHEN: '/dashboard',
};
