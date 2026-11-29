'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ROLE_LABELS, hasPermission, type Permission, type RestaurantDto } from '@rs/shared';

const QUICK_LINKS: { href: string; icon: string; title: string; text: string; perm: Permission }[] = [
  { href: '/kitchen', icon: '👨‍🍳', title: 'Kitchen screen', text: 'Live order queue', perm: 'orders.kitchen' },
  { href: '/waiter', icon: '🧑‍🍽️', title: 'Waiter screen', text: 'Ready orders, payments, tables', perm: 'orders.serve' },
  { href: '/dashboard/activity', icon: '📊', title: 'Today’s activity', text: 'Orders, kitchen time, top items', perm: 'reviews.view' },
  { href: '/dashboard/finance', icon: '💰', title: 'Finances', text: 'Income, expenses, net profit', perm: 'finance.view' },
  { href: '/dashboard/reviews', icon: '⭐', title: 'Reviews', text: 'Food and service ratings', perm: 'reviews.view' },
  { href: '/dashboard/menu', icon: '📋', title: 'Menu', text: 'Items, prices, options', perm: 'menu.manage' },
  { href: '/dashboard/tables', icon: '🔳', title: 'Tables & QR codes', text: 'Print table QR cards', perm: 'menu.manage' },
  { href: '/dashboard/offers', icon: '🎁', title: 'Loyalty offers', text: 'Rewards for digital payers', perm: 'menu.manage' },
];
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { SUB_TONE } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Card, Spinner, formatDate } from '@/components/ui';

export default function DashboardHome() {
  const { user } = useAuth();
  const [restaurant, setRestaurant] = useState<RestaurantDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<RestaurantDto>('/restaurant')
      .then(setRestaurant)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!restaurant || !user) return <Spinner />;

  const sub = restaurant.subscription;
  const subEnd = sub?.status === 'TRIAL' ? sub.trialEndsAt : sub?.currentPeriodEnd;

  return (
    <>
      <PageHeader title={`Welcome, ${user.name.split(' ')[0]}`} description={`${ROLE_LABELS[user.role]} at ${restaurant.name}`} />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Restaurant">
          <div className="flex items-center gap-4">
            <div
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-xl font-bold text-white"
              style={{ background: restaurant.primaryColor }}
              aria-hidden
            >
              {restaurant.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={restaurant.logoUrl} alt="" className="h-full w-full rounded-xl object-cover" />
              ) : (
                restaurant.name.charAt(0)
              )}
            </div>
            <div>
              <p className="font-semibold">{restaurant.name}</p>
              <p className="text-sm text-slate-500">/{restaurant.slug}</p>
            </div>
          </div>
        </Card>
        {sub && (
          <Card title="Plan">
            <div className="flex items-center gap-2">
              <Badge tone={SUB_TONE[sub.status]}>{sub.status}</Badge>
              <span className="font-medium">{sub.plan}</span>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              {sub.status === 'TRIAL' ? 'Trial ends' : 'Paid until'} {formatDate(subEnd)}
            </p>
          </Card>
        )}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {QUICK_LINKS.filter((l) => hasPermission(user.role, l.perm)).map((l) => (
          <Link key={l.href} href={l.href} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-500">
            <p className="text-2xl">{l.icon}</p>
            <p className="mt-1 font-semibold">{l.title}</p>
            <p className="text-sm text-slate-500">{l.text}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
