'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Roles,
  formatPKR,
  type CategoryDto,
  type CustomerSessionDto,
  type MenuItemDto,
  type OrderDto,
  type PendingPaymentDto,
  type WaiterBoardDto,
  type WaiterTableDto,
} from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { addToCart, cartTotal, newKey, setQuantity, toOrderPayload, type CartLine } from '@/lib/cart';
import { beep, useLiveUpdates } from '@/lib/realtime';
import { StaffScreen, minutesSince, useStaffToken } from '@/components/StaffScreen';
import { ItemOptionsSheet } from '@/components/ItemOptionsSheet';
import { Alert, Badge, Button, Modal, cx } from '@/components/ui';

const TABLE_TONE: Record<WaiterTableDto['status'], string> = {
  AVAILABLE: 'bg-white ring-slate-200',
  OCCUPIED: 'bg-sky-50 ring-sky-300',
  NEEDS_ASSISTANCE: 'bg-rose-50 ring-rose-400 animate-pulse',
};

export default function WaiterPage() {
  const token = useStaffToken();
  const [board, setBoard] = useState<WaiterBoardDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<WaiterTableDto | null>(null);
  const [now, setNow] = useState(Date.now());
  const seenReady = useRef<Set<string> | null>(null);
  const seenAssist = useRef<Set<string> | null>(null);
  const seenPay = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const b = await api<WaiterBoardDto>('/waiter/board');
      const readyIds = new Set(b.readyOrders.map((o) => o.id));
      const assistIds = new Set(b.tables.filter((t) => t.status === 'NEEDS_ASSISTANCE').map((t) => t.id));
      const newReady = seenReady.current && [...readyIds].some((id) => !seenReady.current!.has(id));
      const newAssist = seenAssist.current && [...assistIds].some((id) => !seenAssist.current!.has(id));
      const payIds = new Set(b.pendingPayments.map((p) => p.id));
      const newPay = seenPay.current && [...payIds].some((id) => !seenPay.current!.has(id));
      if (newReady || newAssist || newPay) beep(2);
      seenPay.current = payIds;
      seenReady.current = readyIds;
      seenAssist.current = assistIds;
      setBoard(b);
      setSelected((sel) => (sel ? b.tables.find((t) => t.id === sel.id) ?? null : null));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const status = useLiveUpdates(token, ['order.created', 'order.updated', 'table.updated', 'session.updated', 'payment.updated'], () => load(), 20_000);

  const handlePayment = async (p: PendingPaymentDto, action: 'confirm' | 'reject') => {
    let reason: string | undefined;
    if (action === 'reject') {
      const r = window.prompt(p.method === 'DIGITAL' ? 'Why reject? (e.g. payment not received)' : 'Reason');
      if (r === null) return;
      reason = r.trim() || 'Not received';
    } else if (p.method === 'DIGITAL' && !window.confirm(`Did ${formatPKR(p.amount)} with ID ${p.reference} arrive in your account?`)) {
      return;
    }
    setBusy(p.id);
    try {
      await api(`/payments/${p.id}/${action}`, { method: 'POST', body: action === 'reject' ? { reason } : undefined });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      load();
    }
  };

  const serve = async (o: OrderDto) => {
    setBusy(o.id);
    setBoard((b) => (b ? { ...b, readyOrders: b.readyOrders.filter((x) => x.id !== o.id) } : b));
    try {
      await api(`/orders/${o.id}/status`, { method: 'PATCH', body: { status: 'SERVED' } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      load();
    }
  };

  const acknowledge = async (t: WaiterTableDto) => {
    setBusy(t.id);
    try {
      await api(`/waiter/tables/${t.id}/acknowledge`, { method: 'POST' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      load();
    }
  };

  const assistCount = board?.tables.filter((t) => t.status === 'NEEDS_ASSISTANCE').length ?? 0;

  return (
    <StaffScreen title="Waiter" roles={[Roles.WAITER, Roles.MANAGER, Roles.OWNER]} status={status}>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {board && board.pendingPayments.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-600">
            Payments
            <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{board.pendingPayments.length}</span>
          </h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {board.pendingPayments.map((p) => (
              <article key={p.id} className="rounded-xl border-l-4 border-amber-500 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xl font-bold">Table {p.tableLabel}</p>
                  <span className="text-xs text-slate-500">{minutesSince(p.createdAt, now)} min</span>
                </div>
                <p className="mt-1 text-sm">
                  {p.method === 'CASH' ? '💵 Collect cash' : '📱 Check digital payment'} ·{' '}
                  <span className="font-bold">{formatPKR(p.amount)}</span>
                </p>
                {p.reference && (
                  <p className="mt-1 text-xs text-slate-600">
                    Transaction ID: <span className="font-mono font-semibold">{p.reference}</span>
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  <Button className="flex-1" loading={busy === p.id} onClick={() => handlePayment(p, 'confirm')}>
                    {p.method === 'CASH' ? 'Cash received' : 'Payment received'}
                  </Button>
                  <Button variant="secondary" disabled={busy === p.id} onClick={() => handlePayment(p, 'reject')}>
                    Reject
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Ready to serve */}
        <section className="lg:col-span-2">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-600">
            Ready to serve
            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs text-white">{board?.readyOrders.length ?? 0}</span>
          </h2>
          <div className="space-y-3">
            {board?.readyOrders.length === 0 && (
              <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 ring-1 ring-slate-200">No orders waiting. 👍</p>
            )}
            {board?.readyOrders.map((o) => (
              <article key={o.id} className="rounded-xl border-l-4 border-emerald-500 bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-2xl font-bold">→ Table {o.table.label}</p>
                  <span className="text-xs text-slate-500">
                    #{o.number} · {minutesSince(o.updatedAt, now)} min ago
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-700">{o.items.map((it) => `${it.quantity}× ${it.name}`).join(', ')}</p>
                <Button className="mt-3 w-full !py-3" loading={busy === o.id} onClick={() => serve(o)}>
                  Mark served
                </Button>
              </article>
            ))}
          </div>
        </section>

        {/* Tables */}
        <section className="lg:col-span-3">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-600">
            Tables
            {assistCount > 0 && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs text-white">{assistCount} need help</span>}
          </h2>
          {board && board.tables.length === 0 && (
            <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 ring-1 ring-slate-200">
              No tables yet. A manager can add them under Tables & QR codes.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {board?.tables.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelected(t)}
                className={cx('rounded-xl p-3 text-left ring-2 transition hover:shadow', TABLE_TONE[t.status])}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xl font-bold">{t.label}</span>
                  {t.status === 'NEEDS_ASSISTANCE' && <span className="text-lg">🙋</span>}
                </div>
                {t.session ? (
                  <>
                    <p className="mt-1 text-sm font-semibold">{formatPKR(t.session.bill?.total ?? 0)}</p>
                    <p className="text-xs text-slate-500">
                      {t.session.counts.NEW + t.session.counts.PREPARING > 0 && `${t.session.counts.NEW + t.session.counts.PREPARING} cooking · `}
                      {t.session.counts.READY > 0 && <span className="font-semibold text-emerald-700">{t.session.counts.READY} ready · </span>}
                      {minutesSince(t.session.openedAt, now)} min
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">Free · {t.seats} seats</p>
                )}
              </button>
            ))}
          </div>
        </section>
      </div>

      {selected && (
        <TableDetail
          table={selected}
          busy={busy === selected.id}
          onClose={() => setSelected(null)}
          onAcknowledge={() => acknowledge(selected)}
          onChanged={load}
        />
      )}
    </StaffScreen>
  );
}

function TableDetail({
  table,
  busy,
  onClose,
  onAcknowledge,
  onChanged,
}: {
  table: WaiterTableDto;
  busy: boolean;
  onClose: () => void;
  onAcknowledge: () => void;
  onChanged: () => void;
}) {
  const [session, setSession] = useState<CustomerSessionDto | null>(null);
  const [mode, setMode] = useState<'view' | 'order'>('view');
  const [menu, setMenu] = useState<CategoryDto[] | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picking, setPicking] = useState<MenuItemDto | null>(null);
  const [key, setKey] = useState(newKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const sessionId = table.session?.id;
  useEffect(() => {
    if (!sessionId) {
      setSession(null);
      return;
    }
    api<CustomerSessionDto>(`/waiter/sessions/${sessionId}`).then(setSession).catch((e) => setError(errorMessage(e)));
  }, [sessionId, table.session?.bill?.total]);

  useEffect(() => {
    if (mode === 'order' && !menu) api<CategoryDto[]>('/menu').then(setMenu).catch((e) => setError(errorMessage(e)));
  }, [mode, menu]);

  const submit = async () => {
    if (saving || cart.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/waiter/tables/${table.id}/orders`, { method: 'POST', body: toOrderPayload(cart, key) });
      setCart([]);
      setKey(newKey());
      setMode('view');
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const settleCash = async () => {
    const total = session?.bill?.total ?? table.session?.bill?.total ?? 0;
    if (!sessionId || !window.confirm(`Collect ${formatPKR(total)} cash from table ${table.label} and close the bill?`)) return;
    try {
      await api(`/waiter/sessions/${sessionId}/settle-cash`, { method: 'POST', body: { idempotencyKey: newKey() } });
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const closeEmpty = async () => {
    if (!sessionId || !window.confirm(`Free table ${table.label}? Use this only if guests left without ordering.`)) return;
    try {
      await api(`/waiter/sessions/${sessionId}/close`, { method: 'POST' });
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const items = (menu ?? [])
    .filter((c) => c.isActive)
    .flatMap((c) => c.items)
    .filter((i) => !search || i.name.toLowerCase().includes(search.toLowerCase()));

  const liveOrders = session?.orders.filter((o) => o.status !== 'CANCELLED') ?? [];

  return (
    <Modal open title={`Table ${table.label}`} onClose={onClose}>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {table.status === 'NEEDS_ASSISTANCE' && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-rose-50 p-3 ring-1 ring-rose-200">
          <span className="text-sm font-medium text-rose-800">🙋 Guest asked for help</span>
          <Button variant="danger" loading={busy} onClick={onAcknowledge}>
            I’m on it
          </Button>
        </div>
      )}

      {mode === 'view' ? (
        <>
          {!table.session ? (
            <p className="text-sm text-slate-600">Table is free.</p>
          ) : (
            <>
              <ul className="divide-y divide-slate-100">
                {liveOrders.length === 0 && <li className="py-3 text-sm text-slate-500">No orders yet.</li>}
                {liveOrders.map((o) => (
                  <li key={o.id} className="py-2 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">#{o.number}</span>
                      <Badge tone={o.status === 'READY' ? 'green' : o.status === 'SERVED' ? 'slate' : 'amber'}>{o.status}</Badge>
                    </div>
                    <p className="text-slate-600">{o.items.map((it) => `${it.quantity}× ${it.name}`).join(', ')}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 font-semibold">
                <span>Bill</span>
                <span>{formatPKR(session?.bill?.total ?? table.session.bill?.total ?? 0)}</span>
              </div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button className="flex-1" onClick={() => setMode('order')}>
              + Add order
            </Button>
            {table.session && liveOrders.length > 0 && session?.bill?.status === 'OPEN' && (
              <Button variant="secondary" onClick={settleCash}>
                💵 Take cash & close
              </Button>
            )}
            {session?.bill?.status === 'PAYMENT_REQUESTED' && (
              <p className="w-full text-sm text-amber-700">Guest has started paying — confirm it in the Payments list.</p>
            )}
            {table.session && liveOrders.length === 0 && (
              <Button variant="secondary" onClick={closeEmpty}>
                Free table
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search menu…"
            className="mb-3 block w-full rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 focus:outline-none focus:ring-2"
          />
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
            {!menu && <li className="p-3 text-sm text-slate-500">Loading menu…</li>}
            {items.map((i) => (
              <li key={i.id}>
                <button
                  disabled={!i.isAvailable}
                  onClick={() => (i.modifierGroups.length ? setPicking(i) : setCart((c) => addToCart(c, i, [], 1)))}
                  className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-40"
                >
                  <span>{i.name}</span>
                  <span>{i.isAvailable ? formatPKR(i.price) : 'Sold out'}</span>
                </button>
              </li>
            ))}
          </ul>
          {cart.length > 0 && (
            <ul className="mt-3 space-y-2">
              {cart.map((l) => (
                <li key={l.key} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {l.name}
                    {l.modifierNames.length > 0 && <span className="text-slate-500"> · {l.modifierNames.join(', ')}</span>}
                  </span>
                  <span className="flex items-center gap-1">
                    <button className="h-7 w-7 rounded-full ring-1 ring-slate-300" onClick={() => setCart((c) => setQuantity(c, l.key, l.quantity - 1))}>
                      −
                    </button>
                    <span className="w-5 text-center">{l.quantity}</span>
                    <button className="h-7 w-7 rounded-full ring-1 ring-slate-300" onClick={() => setCart((c) => setQuantity(c, l.key, l.quantity + 1))}>
                      +
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" onClick={() => setMode('view')}>
              Back
            </Button>
            <Button className="flex-1" disabled={cart.length === 0} loading={saving} onClick={submit}>
              Send to kitchen{cart.length ? ` · ${formatPKR(cartTotal(cart))}` : ''}
            </Button>
          </div>
        </>
      )}
      <ItemOptionsSheet
        item={picking}
        onClose={() => setPicking(null)}
        onAdd={(item, mods, qty, notes) => {
          setCart((c) => addToCart(c, item, mods, qty, notes));
          setPicking(null);
        }}
      />
    </Modal>
  );
}
