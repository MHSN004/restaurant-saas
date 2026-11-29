'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatPKR, rupeesToPaisa } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Select, Spinner } from '@/components/ui';

interface OfferRow {
  id: string;
  title: string;
  description: string | null;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  validDays: number;
  isActive: boolean;
  issued: number;
  redeemed: number;
}

export default function OffersPage() {
  const [data, setData] = useState<{ offers: OfferRow[]; pushAvailable: boolean; subscribers: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', description: '', discountType: 'PERCENT' as 'PERCENT' | 'FLAT', value: '10', validDays: 30 });
  const [msg, setMsg] = useState({ title: '', body: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api('/offers'));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    const value = Number(form.value);
    run(async () => {
      await api('/offers', {
        method: 'POST',
        body: {
          title: form.title,
          description: form.description.trim() || null,
          discountType: form.discountType,
          discountValue: form.discountType === 'PERCENT' ? Math.round(value) : rupeesToPaisa(value),
          validDays: Number(form.validDays),
        },
      });
      setForm({ ...form, title: '', description: '' });
    }, 'Offer created. Guests who pay digitally will receive it.');
  };

  const broadcast = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await api<{ sent: number; removed: number; failed: number }>('/offers/broadcast', { method: 'POST', body: msg });
      setMsg({ title: '', body: '' });
      setNotice(`Sent to ${r.sent} phone(s).${r.removed ? ` Removed ${r.removed} that unsubscribed.` : ''}`);
    });
  };

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;
  const active = data.offers.find((o) => o.isActive);

  return (
    <>
      <PageHeader title="Loyalty offers" description="After a digital payment, the guest receives your newest active offer as a code they can save on their phone." />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {notice && <div className="mb-4"><Alert tone="success">{notice}</Alert></div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="New offer">
          <form onSubmit={create} className="space-y-3">
            <Field label="Title">
              <Input required maxLength={80} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. 15% off your next visit" />
            </Field>
            <Field label="Details (optional)">
              <Input maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Dine-in only" />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Type">
                <Select value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value as 'PERCENT' | 'FLAT' })}>
                  <option value="PERCENT">% off</option>
                  <option value="FLAT">Rs off</option>
                </Select>
              </Field>
              <Field label={form.discountType === 'PERCENT' ? 'Percent' : 'Rupees'}>
                <Input required type="number" min={1} max={form.discountType === 'PERCENT' ? 90 : 100000} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
              </Field>
              <Field label="Valid (days)">
                <Input required type="number" min={1} max={365} value={form.validDays} onChange={(e) => setForm({ ...form, validDays: Number(e.target.value) })} />
              </Field>
            </div>
            <Button type="submit" loading={busy}>
              Create offer
            </Button>
          </form>
        </Card>

        <Card title="Message past guests">
          {!data.pushAvailable ? (
            <p className="text-sm text-slate-600">Push notifications aren’t set up on the server.</p>
          ) : (
            <form onSubmit={broadcast} className="space-y-3">
              <p className="text-sm text-slate-600">
                <b>{data.subscribers}</b> guest(s) asked to hear about future offers.
              </p>
              <Field label="Title">
                <Input required maxLength={60} value={msg.title} onChange={(e) => setMsg({ ...msg, title: e.target.value })} placeholder="Weekend special" />
              </Field>
              <Field label="Message">
                <Input required maxLength={160} value={msg.body} onChange={(e) => setMsg({ ...msg, body: e.target.value })} placeholder="20% off all karahis this Sunday" />
              </Field>
              <Button type="submit" variant="secondary" disabled={data.subscribers === 0} loading={busy}>
                Send notification
              </Button>
            </form>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Your offers">
        {data.offers.length === 0 ? (
          <EmptyState title="No offers yet">Create one above — it’s the reward guests get for paying digitally.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.offers.map((o) => (
              <li key={o.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{o.title}</p>
                    {o === active && <Badge tone="green">Being given out</Badge>}
                    {!o.isActive && <Badge>Off</Badge>}
                  </div>
                  <p className="text-sm text-slate-600">
                    {o.discountType === 'PERCENT' ? `${o.discountValue}% off` : `${formatPKR(o.discountValue)} off`} · valid {o.validDays} days · {o.issued} given · {o.redeemed} used
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={busy} onClick={() => run(() => api(`/offers/${o.id}`, { method: 'PATCH', body: { isActive: !o.isActive } }))}>
                    {o.isActive ? 'Turn off' : 'Turn on'}
                  </Button>
                  {o.issued === 0 && (
                    <Button variant="ghost" className="!text-rose-600" disabled={busy} onClick={() => window.confirm('Delete this offer?') && run(() => api(`/offers/${o.id}`, { method: 'DELETE' }))}>
                      Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
