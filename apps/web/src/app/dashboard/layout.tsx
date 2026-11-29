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
  if (hasPermission(user.role, 'staff.manage')) nav.push({ href: '/dashboard/staff', label: 'Staff' });
  if (hasPermission(user.role, 'subscription.manage')) nav.push({ href: '/dashboard/subscription', label: 'Subscription' });

  return (
    <AppShell nav={nav} subtitle={user.restaurant?.name}>
      {children}
    </AppShell>
  );
}
