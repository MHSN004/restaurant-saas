'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  formatPKR,
  type CustomerSessionDto,
  type JoinSessionResponse,
  type MenuItemDto,
  type OrderDto,
  type PublicTableMenu,
} from '@rs/shared';
import { ApiError, errorMessage, publicApi } from '@/lib/api';
import { addToCart, cartCount, cartTotal, newKey, setQuantity, toOrderPayload, type CartLine } from '@/lib/cart';
import { useLiveUpdates } from '@/lib/realtime';
import { ItemOptionsSheet } from '@/components/ItemOptionsSheet';
import { PayPanel } from '@/components/guest/PayPanel';
import { Alert, Button, Modal, Spinner, cx } from '@/components/ui';

const STATUS_COPY: Record<OrderDto['status'], { label: string; tone: string }> = {
  NEW: { label: 'Sent to kitchen', tone: 'bg-sky-100 text-sky-800' },
  PREPARING: { label: 'Being prepared', tone: 'bg-amber-100 text-amber-800' },
  READY: { label: 'Ready — on its way', tone: 'bg-emerald-100 text-emerald-800' },
  SERVED: { label: 'Served', tone: 'bg-slate-100 text-slate-700' },
  CANCELLED: { label: 'Cancelled', tone: 'bg-rose-100 text-rose-800' },
};

/** Per-table storage keys so two tables on one phone never mix. */
const keys = (qr: string) => ({ token: `rs.t.${qr}.token`, cart: `rs.t.${qr}.cart`, pending: `rs.t.${qr}.pendingKey` });

function store<T>(key: string, value: T | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export default function TablePage() {
  const { qrToken } = useParams<{ qrToken: string }>();
  const k = useMemo(() => keys(qrToken), [qrToken]);

  const [menu, setMenu] = useState<PublicTableMenu | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [session, setSession] = useState<CustomerSessionDto | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picking, setPicking] = useState<MenuItemDto | null>(null);
  const [view, setView] = useState<'menu' | 'cart' | 'orders'>('menu');
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState('');
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [assistSent, setAssistSent] = useState(false);
  const catRefs = useRef<Record<string, HTMLElement | null>>({});

  // ── Load menu + restore session/cart ──
  const loadMenu = useCallback(async () => {
    try {
      setMenu(await publicApi<PublicTableMenu>(`/public/tables/${encodeURIComponent(qrToken)}`));
    } catch (err) {
      setFatal(errorMessage(err));
    }
  }, [qrToken]);

  useEffect(() => {
    loadMenu();
    setCart(load<CartLine[]>(k.cart) ?? []);
    setToken(load<string>(k.token));
  }, [loadMenu, k]);

  useEffect(() => store(k.cart, cart.length ? cart : null), [cart, k]);

  const refreshSession = useCallback(async () => {
    if (!token) return;
    try {
      setSession(await publicApi<CustomerSessionDto>('/public/session', { token }));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        // Session ended (paid / closed). Start fresh on next order.
        store(k.token, null);
        setToken(null);
        setSession(null);
      }
    }
  }, [token, k]);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const wasPaid = useRef(false);
  useEffect(() => {
    const paidNow = session?.bill?.status === 'PAID';
    if (paidNow && !wasPaid.current && session) {
      setView('orders');
      setToast('Payment confirmed. Thank you!');
    }
    wasPaid.current = !!paidNow;
  }, [session]);

  useLiveUpdates(token, ['order.created', 'order.updated', 'session.updated', 'payment.updated'], (event, payload) => {
    refreshSession();
    if (event === 'order.updated' && payload.status === 'READY') setToast(`Order #${payload.orderNumber} is ready and on its way!`);
  });

  const newVisit = () => {
    store(k.token, null);
    setToken(null);
    setSession(null);
    wasPaid.current = false;
    setView('menu');
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // ── Actions ──
  const ensureSession = async (): Promise<string> => {
    if (token) return token;
    const res = await publicApi<JoinSessionResponse>(`/public/tables/${encodeURIComponent(qrToken)}/join`, { method: 'POST' });
    store(k.token, res.token);
    setToken(res.token);
    setSession(res.session);
    return res.token;
  };

  const placeOrder = async () => {
    if (placing || cart.length === 0) return;
    setPlacing(true);
    setError(null);
    // Reuse the same key until the order succeeds, so a retry after a dropped connection can't double-order.
    const idempotencyKey = load<string>(k.pending) ?? newKey();
    store(k.pending, idempotencyKey);
    try {
      let t = await ensureSession();
      try {
        await publicApi<OrderDto>('/public/session/orders', { method: 'POST', token: t, body: toOrderPayload(cart, idempotencyKey, orderNotes) });
      } catch (err) {
        // Stale session (table was closed/paid): join a fresh one and retry once with a new key.
        if (err instanceof ApiError && (err.status === 401 || err.code === 'SESSION_CLOSED')) {
          store(k.token, null);
          setToken(null);
          const res = await publicApi<JoinSessionResponse>(`/public/tables/${encodeURIComponent(qrToken)}/join`, { method: 'POST' });
          store(k.token, res.token);
          setToken(res.token);
          t = res.token;
          const retryKey = newKey();
          store(k.pending, retryKey);
          await publicApi<OrderDto>('/public/session/orders', { method: 'POST', token: t, body: toOrderPayload(cart, retryKey, orderNotes) });
        } else {
          throw err;
        }
      }
      store(k.pending, null);
      setCart([]);
      setOrderNotes('');
      setView('orders');
      setToast('Order sent to the kitchen!');
      setSession(await publicApi<CustomerSessionDto>('/public/session', { token: t }));
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'ITEM_UNAVAILABLE' || err.code === 'ITEM_NOT_FOUND')) {
        const ids = ((err.details as { menuItemIds?: string[] } | undefined)?.menuItemIds) ?? [];
        setCart((c) => c.filter((l) => !ids.includes(l.menuItemId)));
        store(k.pending, null);
        loadMenu();
      }
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 409) store(k.pending, null);
      setError(errorMessage(err));
    } finally {
      setPlacing(false);
    }
  };

  const callWaiter = async () => {
    try {
      const t = await ensureSession();
      await publicApi('/public/session/assist', { method: 'POST', token: t });
      setAssistSent(true);
      setToast('A waiter is on the way.');
      setTimeout(() => setAssistSent(false), 60_000);
    } catch (err) {
      setToast(errorMessage(err));
    }
  };

  // ── Render ──
  if (fatal) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm rounded-2xl bg-white p-6 text-center shadow ring-1 ring-slate-200">
          <p className="text-4xl">🍽️</p>
          <h1 className="mt-3 text-lg font-semibold">We can’t open this table</h1>
          <p className="mt-2 text-sm text-slate-600">{fatal}</p>
          <Button className="mt-5" variant="secondary" onClick={() => location.reload()}>
            Try again
          </Button>
        </div>
      </main>
    );
  }
  if (!menu) return <Spinner label="Opening menu…" />;

  const brand = menu.restaurant.primaryColor;
  const count = cartCount(cart);
  const total = cartTotal(cart);
  const activeOrders = session?.orders.filter((o) => o.status !== 'CANCELLED') ?? [];

  return (
    <div className="min-h-screen bg-slate-50 pb-28" style={{ ['--brand' as string]: brand }}>
      {/* Header */}
      <header className="sticky top-0 z-20 bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          {menu.restaurant.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={menu.restaurant.logoUrl} alt="" className="h-10 w-10 rounded-xl object-cover" />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-xl text-lg font-bold text-white" style={{ background: brand }}>
              {menu.restaurant.name.charAt(0)}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{menu.restaurant.name}</p>
            <p className="text-xs text-slate-500">Table {menu.table.label}</p>
          </div>
          <button
            onClick={callWaiter}
            disabled={assistSent}
            className="rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-slate-300 disabled:opacity-60"
          >
            {assistSent ? 'Waiter called ✓' : '🙋 Call waiter'}
          </button>
        </div>
        <nav className="mx-auto flex max-w-3xl gap-1 px-4 pb-2">
          {(['menu', 'orders'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cx('rounded-full px-4 py-1.5 text-sm font-medium', view === v ? 'text-white' : 'text-slate-600')}
              style={view === v ? { background: brand } : undefined}
            >
              {v === 'menu' ? 'Menu' : `My orders${activeOrders.length ? ` (${activeOrders.length})` : ''}`}
            </button>
          ))}
        </nav>
        {view === 'menu' && menu.categories.length > 1 && (
          <div className="mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 pb-3 [scrollbar-width:none]">
            {menu.categories.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setActiveCat(c.id);
                  catRefs.current[c.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={cx(
                  'shrink-0 rounded-full px-3 py-1 text-xs font-medium ring-1',
                  activeCat === c.id ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200',
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {view === 'menu' && (
          <>
            {menu.featured.length > 0 && (
              <section className="mb-6">
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">⭐ Favourites</h2>
                <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
                  {menu.featured.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setPicking(item)}
                      className="w-40 shrink-0 overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-1 ring-slate-200"
                    >
                      {item.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.imageUrl} alt="" className="h-24 w-full object-cover" />
                      ) : (
                        <div className="h-24 w-full" style={{ background: `${brand}22` }} />
                      )}
                      <div className="p-3">
                        <p className="line-clamp-1 text-sm font-medium">{item.name}</p>
                        <p className="text-sm font-semibold" style={{ color: brand }}>
                          {formatPKR(item.price)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {menu.categories.length === 0 && (
              <p className="py-16 text-center text-slate-500">The menu is being updated. Please ask a member of staff.</p>
            )}

            {menu.categories.map((c) => (
              <section key={c.id} ref={(el) => { catRefs.current[c.id] = el; }} className="mb-6 scroll-mt-40">
                <h2 className="mb-2 text-lg font-semibold">{c.name}</h2>
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
                  {c.items.map((item) => (
                    <li key={item.id}>
                      <button
                        disabled={!item.isAvailable}
                        onClick={() => setPicking(item)}
                        className="flex w-full gap-3 p-4 text-left disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{item.name}</p>
                          {item.description && <p className="mt-0.5 line-clamp-2 text-sm text-slate-500">{item.description}</p>}
                          <p className="mt-1 text-sm font-semibold">
                            {item.isAvailable ? formatPKR(item.price) : 'Sold out'}
                          </p>
                        </div>
                        {item.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}

        {view === 'orders' && (
          <section className="space-y-4">
            {!session || session.orders.length === 0 ? (
              <p className="py-16 text-center text-slate-500">You haven’t ordered yet. Pick something from the menu.</p>
            ) : (
              <>
                {session.orders
                  .slice()
                  .reverse()
                  .map((o) => (
                    <article key={o.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold">Order #{o.number}</p>
                        <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', STATUS_COPY[o.status].tone)}>
                          {STATUS_COPY[o.status].label}
                        </span>
                      </div>
                      <ul className="mt-2 space-y-1 text-sm text-slate-700">
                        {o.items.map((it) => (
                          <li key={it.id} className="flex justify-between gap-2">
                            <span>
                              {it.quantity}× {it.name}
                              {it.modifiers.length > 0 && <span className="text-slate-500"> · {it.modifiers.map((m) => m.name).join(', ')}</span>}
                            </span>
                            <span className={o.status === 'CANCELLED' ? 'line-through' : ''}>{formatPKR(it.lineTotal)}</span>
                          </li>
                        ))}
                      </ul>
                    </article>
                  ))}
                {session.bill && session.bill.status !== 'PAID' && (
                  <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                    <div className="flex justify-between text-lg font-semibold">
                      <span>Bill so far</span>
                      <span>{formatPKR(session.bill.subtotal)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">You can keep ordering until you pay.</p>
                  </div>
                )}
                {token && <PayPanel session={session} token={token} brand={brand} onSession={setSession} onNewVisit={newVisit} />}
              </>
            )}
          </section>
        )}
      </main>

      {/* Cart bar */}
      {count > 0 && view !== 'cart' && (
        <div className="fixed inset-x-0 bottom-0 z-30 p-3">
          <button
            onClick={() => setView('cart')}
            className="mx-auto flex w-full max-w-3xl items-center justify-between rounded-2xl px-5 py-4 font-semibold text-white shadow-xl"
            style={{ background: brand }}
          >
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-sm">{count}</span>
            <span>View order</span>
            <span>{formatPKR(total)}</span>
          </button>
        </div>
      )}

      <Modal open={view === 'cart'} title="Your order" onClose={() => setView('menu')}>
        {cart.length === 0 ? (
          <p className="py-6 text-center text-slate-500">Your order is empty.</p>
        ) : (
          <>
            {error && (
              <div className="mb-3">
                <Alert>{error}</Alert>
              </div>
            )}
            <ul className="divide-y divide-slate-100">
              {cart.map((l) => (
                <li key={l.key} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{l.name}</p>
                    {(l.modifierNames.length > 0 || l.notes) && (
                      <p className="text-xs text-slate-500">{[...l.modifierNames, l.notes].filter(Boolean).join(' · ')}</p>
                    )}
                    <p className="text-sm font-semibold">{formatPKR(l.unitPrice * l.quantity)}</p>
                  </div>
                  <div className="flex items-center rounded-full ring-1 ring-slate-300">
                    <button className="h-8 w-8" onClick={() => setCart((c) => setQuantity(c, l.key, l.quantity - 1))} aria-label="Decrease">
                      −
                    </button>
                    <span className="w-6 text-center text-sm font-semibold">{l.quantity}</span>
                    <button className="h-8 w-8" onClick={() => setCart((c) => setQuantity(c, l.key, l.quantity + 1))} aria-label="Increase">
                      +
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <textarea
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              maxLength={300}
              rows={2}
              placeholder="Note for the kitchen (optional)"
              className="mt-3 block w-full rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 focus:outline-none focus:ring-2"
            />
            <div className="mt-4 flex items-center justify-between text-lg font-semibold">
              <span>Total</span>
              <span>{formatPKR(total)}</span>
            </div>
            <Button className="mt-4 w-full !py-3 text-base" style={{ background: brand }} loading={placing} onClick={placeOrder}>
              Place order
            </Button>
          </>
        )}
      </Modal>

      <ItemOptionsSheet
        item={picking}
        accent={brand}
        onClose={() => setPicking(null)}
        onAdd={(item, mods, qty, notes) => {
          setCart((c) => addToCart(c, item, mods, qty, notes));
          setPicking(null);
          setToast(`Added ${item.name}`);
        }}
      />

      {toast && (
        <div role="status" className="fixed inset-x-0 top-20 z-50 mx-auto w-fit rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
