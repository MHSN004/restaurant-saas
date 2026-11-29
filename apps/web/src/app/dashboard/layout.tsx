'use client';

import type { ReactNode } from 'react';
import { Roles, hasPermission } from '@rs/shared';
import { useRequireRole } from '@/lib/auth';
import { AppShell, type NavItem } from '@/components/AppShell';
import { Spinner } from '@/components/ui';

const STAFF = [Roles.OWNER, Roles.MANAGER, Roles.WAITER, Roles.KITCHEN] as const;

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { user } = useRequireRole(STAFF);
  if (!user) return <Spinner />;

  const nav: NavItem[] = [{ href: '/dashboard', label: 'Overview' }];
  if (hasPermission(user.role, 'reviews.view')) nav.push({ href: '/dashboard/activity', label: 'Today’s activity' });
  if (hasPermission(user.role, 'finance.view')) {
    nav.push({ href: '/dashboard/finance', label: 'Finances' });
    nav.push({ href: '/dashboard/expenses', label: 'Expenses' });
  }
  if (hasPermission(user.role, 'orders.kitchen')) nav.push({ href: '/kitchen', label: 'Kitchen screen' });
  if (hasPermission(user.role, 'orders.serve')) nav.push({ href: '/waiter', label: 'Waiter screen' });
  if (hasPermission(user.role, 'menu.manage')) {
    nav.push({ href: '/dashboard/menu', label: 'Menu' });
    nav.push({ href: '/dashboard/tables', label: 'Tables & QR codes' });
  }
  if (hasPermission(user.role, 'reviews.view')) nav.push({ href: '/dashboard/reviews', label: 'Reviews' });
  if (hasPermission(user.role, 'menu.manage')) nav.push({ href: '/dashboard/offers', label: 'Loyalty offers' });
  if (hasPermission(user.role, 'restaurant.branding')) {
    nav.push({ href: '/dashboard/branding', label: 'Branding' });
    nav.push({ href: '/dashboard/payments', label: 'Payments' });
  }
  if (hasPermission(user.role, 'staff.manage')) nav.push({ href: '/dashboard/staff', label: 'Staff' });
  if (hasPermission(user.role, 'subscription.manage')) nav.push({ href: '/dashboard/subscription', label: 'Subscription' });

  return (
    <AppShell nav={nav} subtitle={user.restaurant?.name}>
      {children}
    </AppShell>
  );
}
