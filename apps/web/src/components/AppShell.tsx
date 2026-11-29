'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ROLE_LABELS } from '@rs/shared';
import { useAuth } from '@/lib/auth';
import { APP_NAME } from '@/lib/config';
import { cx } from './ui';

export interface NavItem {
  href: string;
  label: string;
}

export function AppShell({ nav, subtitle, children }: { nav: NavItem[]; subtitle?: string; children: ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const onLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const links = (
    <nav className="flex flex-col gap-1">
      {nav.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            className={cx(
              'rounded-lg px-3 py-2 text-sm font-medium transition',
              active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex print:hidden items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <span className="font-semibold text-brand-700">{APP_NAME}</span>
        <button onClick={() => setOpen((v) => !v)} className="rounded-md p-2 text-slate-600 hover:bg-slate-100" aria-label="Menu">
          ☰
        </button>
      </header>
      {open && <div className="border-b border-slate-200 bg-white p-3 lg:hidden">{links}</div>}

      {/* Desktop sidebar */}
      <aside className="hidden print:!hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white p-4 lg:flex">
        <div className="mb-6 px-3">
          <p className="text-lg font-bold text-brand-700">{APP_NAME}</p>
          {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
        {links}
        <div className="mt-auto border-t border-slate-200 px-3 pt-4">
          <p className="truncate text-sm font-medium">{user?.name}</p>
          <p className="truncate text-xs text-slate-500">{user ? ROLE_LABELS[user.role] : ''}</p>
          <button onClick={onLogout} className="mt-3 text-sm font-medium text-rose-600 hover:underline">
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-6xl">{children}</div>
        <div className="mt-8 text-center lg:hidden print:hidden">
          <button onClick={onLogout} className="text-sm font-medium text-rose-600">
            Sign out
          </button>
        </div>
      </main>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}
