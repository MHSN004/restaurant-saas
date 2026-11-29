'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ROLE_LABELS, Roles, type Role } from '@rs/shared';
import { useAuth, useRequireRole } from '@/lib/auth';
import { tokens } from '@/lib/api';
import { LiveDot, type LiveStatus } from '@/lib/realtime';
import { Spinner } from './ui';

/** Full-screen layout for tablet/phone work screens (kitchen, waiter). */
export function StaffScreen({
  title,
  roles,
  status,
  actions,
  children,
}: {
  title: string;
  roles: readonly Role[];
  status: LiveStatus;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { user } = useRequireRole(roles);
  const { logout } = useAuth();
  if (!user) return <Spinner />;
  const canDashboard = user.role === Roles.OWNER || user.role === Roles.MANAGER;
  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold">{title}</h1>
            <p className="truncate text-xs text-slate-500">
              {user.restaurant?.name} · {user.name} ({ROLE_LABELS[user.role]})
            </p>
          </div>
          <LiveDot status={status} />
          {actions}
          {canDashboard && (
            <Link href="/dashboard" className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 ring-1 ring-slate-300">
              Dashboard
            </Link>
          )}
          <button
            onClick={async () => {
              await logout();
              location.href = '/login';
            }}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-rose-600 ring-1 ring-rose-200"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="p-3 sm:p-4">{children}</main>
    </div>
  );
}

/** Token getter for the socket; re-read on every reconnect so it follows refreshes. */
const readAccess = () => tokens.access;
export function useStaffToken(): (() => string | null) | null {
  const { user } = useAuth();
  return user ? readAccess : null;
}

export function minutesSince(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}
