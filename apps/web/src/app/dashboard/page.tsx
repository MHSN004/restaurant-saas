'use client';

import { useEffect, useState } from 'react';
import { ROLE_LABELS, type RestaurantDto } from '@rs/shared';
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
      <Card className="mt-4" title="Coming next">
        <p className="text-sm text-slate-600">
          Menu, tables and QR codes, the live kitchen queue, waiter alerts, billing, reviews and finances will appear here as
          they are released.
        </p>
      </Card>
    </>
  );
}
