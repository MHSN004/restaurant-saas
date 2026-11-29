'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Roles, type OrderDto, type OrderStatus } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { beep, useLiveUpdates } from '@/lib/realtime';
import { StaffScreen, minutesSince, useStaffToken } from '@/components/StaffScreen';
import { Alert, Button, cx } from '@/components/ui';

const COLUMNS: { status: OrderStatus; title: string; next?: OrderStatus; action?: string; tone: string }[] = [
  { status: 'NEW', title: 'New', next: 'PREPARING', action: 'Start preparing', tone: 'border-sky-400' },
  { status: 'PREPARING', title: 'Preparing', next: 'READY', action: 'Mark ready', tone: 'border-amber-400' },
  { status: 'READY', title: 'Ready for pickup', tone: 'border-emerald-500' },
];

export default function KitchenPage() {
  const token = useStaffToken();
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sound, setSound] = useState(true);
  const [now, setNow] = useState(Date.now());
  const known = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api<OrderDto[]>('/kitchen/orders');
      // Beep for orders we haven't seen before (not on first load).
      if (known.current && sound && list.some((o) => o.status === 'NEW' && !known.current!.has(o.id))) beep(3);
      known.current = new Set(list.map((o) => o.id));
      setOrders(list);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [sound]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const status = useLiveUpdates(token, ['order.created', 'order.updated'], () => load(), 20_000);

  const advance = async (o: OrderDto, to: OrderStatus) => {
    if (to === 'CANCELLED' && !window.confirm(`Cancel order #${o.number} for table ${o.table.label}?`)) return;
    setBusy(o.id);
    // Optimistic move; rolled back by the reload if the server disagrees.
    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, status: to } : x)));
    try {
      await api(`/orders/${o.id}/status`, { method: 'PATCH', body: { status: to } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      load();
    }
  };

  return (
    <StaffScreen
      title="Kitchen"
      roles={[Roles.KITCHEN, Roles.MANAGER, Roles.OWNER]}
      status={status}
      actions={
        <button
          onClick={() => {
            setSound((s) => !s);
            beep(1); // also unlocks audio on iOS after a tap
          }}
          className="rounded-lg px-3 py-1.5 text-sm ring-1 ring-slate-300"
        >
          {sound ? '🔔 Sound on' : '🔕 Sound off'}
        </button>
      }
    >
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = orders.filter((o) => o.status === col.status);
          return (
            <section key={col.status} className="rounded-2xl bg-slate-200/60 p-3">
              <h2 className="mb-3 flex items-center justify-between px-1 text-sm font-semibold uppercase tracking-wide text-slate-600">
                {col.title}
                <span className="rounded-full bg-white px-2 py-0.5 text-xs">{list.length}</span>
              </h2>
              <div className="space-y-3">
                {list.length === 0 && <p className="px-1 py-6 text-center text-sm text-slate-500">Nothing here</p>}
                {list.map((o) => {
                  const mins = minutesSince(o.createdAt, now);
                  return (
                    <article key={o.id} className={cx('rounded-xl border-l-4 bg-white p-4 shadow-sm', col.tone)}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-2xl font-bold">Table {o.table.label}</p>
                          <p className="text-xs text-slate-500">
                            #{o.number} · {o.source === 'STAFF' ? 'by waiter' : 'by guest'}
                          </p>
                        </div>
                        <span
                          className={cx(
                            'rounded-full px-2 py-0.5 text-xs font-semibold',
                            mins >= 20 ? 'bg-rose-100 text-rose-700' : mins >= 10 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600',
                          )}
                        >
                          {mins} min
                        </span>
                      </div>
                      <ul className="mt-3 space-y-1.5">
                        {o.items.map((it) => (
                          <li key={it.id} className="text-base">
                            <span className="font-semibold">{it.quantity}×</span> {it.name}
                            {it.modifiers.length > 0 && (
                              <span className="block pl-6 text-sm text-slate-600">{it.modifiers.map((m) => m.name).join(', ')}</span>
                            )}
                            {it.notes && <span className="block pl-6 text-sm font-medium text-rose-700">“{it.notes}”</span>}
                          </li>
                        ))}
                      </ul>
                      {o.notes && <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-sm text-amber-900">Note: {o.notes}</p>}
                      <div className="mt-3 flex gap-2">
                        {col.next && (
                          <Button className="flex-1 !py-3" loading={busy === o.id} onClick={() => advance(o, col.next!)}>
                            {col.action}
                          </Button>
                        )}
                        {o.status === 'NEW' && (
                          <Button variant="ghost" disabled={busy === o.id} onClick={() => advance(o, 'CANCELLED')}>
                            Cancel
                          </Button>
                        )}
                        {o.status === 'READY' && <p className="py-2 text-sm text-emerald-700">Waiting for waiter…</p>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </StaffScreen>
  );
}
