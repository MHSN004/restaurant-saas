'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PLANS, SUBSCRIPTION_PAYMENT_METHODS, formatPKR, type Plan, type SubscriptionDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { SUB_TONE, type SubscriptionPaymentDto } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, formatDate } from '@/components/ui';

type Method = (typeof SUBSCRIPTION_PAYMENT_METHODS)[number];
const TONE = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' } as const;

export default function SubscriptionPage() {
  const [data, setData] = useState<{ subscription: SubscriptionDto | null; payments: SubscriptionPaymentDto[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    plan: 'STARTER' as Plan,
    months: 1,
    amountRupees: '',
    method: 'BANK_TRANSFER' as Method,
    reference: '',
  });

  const load = useCallback(async () => {
    try {
      setData(await api<{ subscription: SubscriptionDto | null; payments: SubscriptionPaymentDto[] }>('/subscription'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (data?.subscription) setForm((f) => ({ ...f, plan: data.subscription!.plan }));
  }, [data?.subscription]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api('/subscription/payments', {
        method: 'POST',
        body: { ...form, months: Number(form.months), amountRupees: Number(form.amountRupees) },
      });
      setNotice('Payment submitted. It will show as approved once the platform team verifies it.');
      setForm((f) => ({ ...f, amountRupees: '', reference: '' }));
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!data) return error ? <Alert>{error}</Alert> : <Spinner />;
  const sub = data.subscription;

  return (
    <>
      <PageHeader title="Subscription" description="Your plan, and payments you have sent to the platform." />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Current plan">
            {sub ? (
              <>
                <div className="flex items-center gap-2">
                  <Badge tone={SUB_TONE[sub.status]}>{sub.status}</Badge>
                  <span className="text-lg font-semibold">{sub.plan}</span>
                </div>
                <p className="mt-2 text-sm text-slate-600">
                  {sub.status === 'TRIAL'
                    ? `Trial ends ${formatDate(sub.trialEndsAt)}`
                    : `Paid until ${formatDate(sub.currentPeriodEnd)}`}
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-600">No subscription found.</p>
            )}
          </Card>
          <Card title="Record a payment">
            <form onSubmit={onSubmit} className="space-y-3">
              {error && <Alert>{error}</Alert>}
              {notice && <Alert tone="success">{notice}</Alert>}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Plan">
                  <Select value={form.plan} onChange={(e) => setForm((f) => ({ ...f, plan: e.target.value as Plan }))}>
                    {PLANS.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Months">
                  <Input
                    type="number"
                    min={1}
                    max={24}
                    value={form.months}
                    onChange={(e) => setForm((f) => ({ ...f, months: Number(e.target.value) }))}
                  />
                </Field>
              </div>
              <Field label="Amount paid (Rs)">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  required
                  value={form.amountRupees}
                  onChange={(e) => setForm((f) => ({ ...f, amountRupees: e.target.value }))}
                />
              </Field>
              <Field label="Paid via">
                <Select value={form.method} onChange={(e) => setForm((f) => ({ ...f, method: e.target.value as Method }))}>
                  {SUBSCRIPTION_PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Transaction ID / reference">
                <Input required value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
              </Field>
              <Button type="submit" className="w-full" loading={saving}>
                Submit for approval
              </Button>
            </form>
          </Card>
        </div>
        <Card title="Payment history" className="lg:col-span-3">
          {data.payments.length === 0 ? (
            <EmptyState title="No payments yet" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.payments.map((p) => (
                <li key={p.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      {formatPKR(p.amount)} · {p.plan} · {p.months} mo
                    </p>
                    <Badge tone={TONE[p.status]}>{p.status}</Badge>
                  </div>
                  <p className="mt-0.5 break-all text-xs text-slate-500">
                    {p.method.replace('_', ' ')} · Ref {p.reference} · {formatDate(p.createdAt)}
                    {p.note ? ` · ${p.note}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
