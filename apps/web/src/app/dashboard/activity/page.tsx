'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatPKR, type ActivityDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useRequireRole } from '@/lib/auth';
import { isoToday } from '@/lib/dates';
import { useLiveUpdates } from '@/lib/realtime';
import { useStaffToken } from '@/components/StaffScreen';
import { PageHeader } from '@/components/AppShell';
import { Alert, Card, Input, Spinner, Stat } from '@/components/ui';

const ACTION_LABELS: Record<string, string> = {
  'payment.confirmed': 'confirmed a payment',
  'payment.rejected': 'rejected a payment',
  'payment.cash_settled': 'took cash and closed a table',
  'order.cancelled': 'cancelled an order',
  'session.closed_empty': 'freed an empty table',
  'staff.created': 'added a staff member',
  'staff.updated': 'updated a staff member',
  'restaurant.branding_updated': 'changed branding',
  'restaurant.payment_settings_updated': 'changed payment settings',
  'table.qr_rotated': 'replaced a table QR code',
  'expense.created': 'added an expense',
  'expense.updated': 'edited an expense',
  'expense.deleted': 'deleted an expense',
  'auth.login_failed': 'failed to sign in',
  'auth.refresh_reuse_detected': 'had a suspicious session (signed out)',
  'subscription.payment_submitted': 'submitted a subscription payment',
  'subscription.payment_approved': 'subscription payment approved',
  'subscription.payment_rejected': 'subscription payment rejected',
  'restaurant.created': 'restaurant created',
  'restaurant.suspended': 'restaurant suspended',
  'restaurant.activated': 'restaurant reactivated',
};

function describeMeta(meta: unknown): string {
  if (!meta || typeof meta !== 'object') return '';
  const m = meta as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof m.amount === 'number') parts.push(formatPKR(m.amount));
  if (typeof m.reason === 'string') parts.push(`“${m.reason}”`);
  if (typeof m.category === 'string') parts.push(m.category);
  return parts.join(' · ');
}

export default function ActivityPage() {
  const { user } = useRequireRole(['OWNER', 'MANAGER']);
  const token = useStaffToken();
  const [date, setDate] = useState(isoToday());
  const [data, setData] = useState<ActivityDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<ActivityDto>(`/activity?date=${date}`));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [date]);

  useEffect(() => {
    if (user) load();
  }, [load, user]);

  const live = date === isoToday();
  useLiveUpdates(live ? token : null, ['order.created', 'order.updated', 'payment.updated', 'table.updated'], () => load(), 60_000);

  if (!user || !data) return error ? <Alert>{error}</Alert> : <Spinner />;
  const o = data.orders;

  return (
    <>
      <PageHeader
        title="Daily activity"
        description={live ? 'Live view of today’s service.' : 'What happened on this day.'}
        actions={<Input type="date" value={date} max={isoToday()} onChange={(e) => setDate(e.target.value || isoToday())} className="!w-44" aria-label="Date" />}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Orders" value={o.total} />
        <Stat label="Tables in use" value={`${data.openTables} / ${data.totalTables}`} />
        <Stat label="Avg kitchen time" value={data.avgPrepMinutes !== null ? `${data.avgPrepMinutes} min` : '—'} />
        <Stat label="Low reviews" value={`${data.reviews.low} of ${data.reviews.count}`} tone={data.reviews.low > 0 ? 'amber' : undefined} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Orders by status">
          <dl className="space-y-2 text-sm">
            {[
              ['New', o.new],
              ['Preparing', o.preparing],
              ['Ready', o.ready],
              ['Served', o.served],
              ['Cancelled', o.cancelled],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between"><dt>{k}</dt><dd className="font-semibold">{v}</dd></div>
            ))}
            <div className="flex justify-between border-t border-slate-100 pt-2"><dt>Payments confirmed</dt><dd className="font-semibold">{data.paymentsConfirmed}</dd></div>
            <div className="flex justify-between"><dt>Waiting for staff</dt><dd className="font-semibold text-amber-700">{data.pendingPayments}</dd></div>
          </dl>
        </Card>
        <Card title="Top items">
          {data.topItems.length === 0 ? <p className="text-sm text-slate-500">No orders yet.</p> : (
            <ol className="space-y-2 text-sm">
              {data.topItems.map((t, i) => (
                <li key={t.name} className="flex justify-between"><span>{i + 1}. {t.name}</span><span className="font-semibold">{t.quantity}</span></li>
              ))}
            </ol>
          )}
        </Card>
        <Card title="Recent actions">
          {data.feed.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
            <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
              {data.feed.map((f) => (
                <li key={f.id}>
                  <span className="font-medium">{f.actor ?? 'System'}</span> {ACTION_LABELS[f.action] ?? f.action}
                  {describeMeta(f.meta) && <span className="text-slate-500"> · {describeMeta(f.meta)}</span>}
                  <span className="block text-xs text-slate-400">{new Date(f.createdAt).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
