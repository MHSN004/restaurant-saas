'use client';

import type { ReactNode } from 'react';
import { Roles } from '@rs/shared';
import { useRequireRole } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { Spinner } from '@/components/ui';

const NAV = [
  { href: '/admin', label: 'Restaurants' },
  { href: '/admin/payments', label: 'Subscription payments' },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { user } = useRequireRole([Roles.SUPER_ADMIN]);
  if (!user) return <Spinner />;
  return (
    <AppShell nav={NAV} subtitle="Platform administration">
      {children}
    </AppShell>
  );
}
