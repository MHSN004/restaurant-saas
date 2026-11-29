'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { PaymentInfoDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/AppShell';
import { Alert, Button, Card, Field, Input, Spinner } from '@/components/ui';

export default function PaymentSettingsPage() {
  const { user } = useAuth();
  const isOwner = user?.role === 'OWNER';
  const [form, setForm] = useState<PaymentInfoDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<PaymentInfoDto>('/restaurant/payment-settings').then(setForm).catch((e) => setError(errorMessage(e)));
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const clean = (v: string | null) => (v && v.trim() ? v.trim() : null);
      setForm(
        await api<PaymentInfoDto>('/restaurant/payment-settings', {
          method: 'PATCH',
          body: {
            digitalPaymentsEnabled: form.digitalPaymentsEnabled,
            paymentAccountTitle: clean(form.paymentAccountTitle),
            paymentAccountNumber: clean(form.paymentAccountNumber),
            paymentQrUrl: clean(form.paymentQrUrl),
            paymentInstructions: clean(form.paymentInstructions),
          },
        }),
      );
      setNotice('Saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!form) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <>
      <PageHeader
        title="Payments"
        description="Cash is always available. Turn on “Scan & pay” to let guests pay to your own Raast / JazzCash / Easypaisa account."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Scan & pay (digital)">
          <form onSubmit={save} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            {notice && <Alert tone="success">{notice}</Alert>}
            {!isOwner && <Alert tone="info">Only the owner can change payment details.</Alert>}
            <label className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
              <input
                type="checkbox"
                className="h-5 w-5"
                disabled={!isOwner}
                checked={form.digitalPaymentsEnabled}
                onChange={(e) => setForm({ ...form, digitalPaymentsEnabled: e.target.checked })}
              />
              <span>
                <span className="block font-medium">Accept digital payments</span>
                <span className="text-xs text-slate-500">Guests pay, enter the transaction ID, and your staff confirm it arrived.</span>
              </span>
            </label>
            <Field label="Account title">
              <Input disabled={!isOwner} value={form.paymentAccountTitle ?? ''} onChange={(e) => setForm({ ...form, paymentAccountTitle: e.target.value })} placeholder="e.g. Karachi Kitchen (Pvt) Ltd" />
            </Field>
            <Field label="Account / wallet number or Raast ID">
              <Input disabled={!isOwner} value={form.paymentAccountNumber ?? ''} onChange={(e) => setForm({ ...form, paymentAccountNumber: e.target.value })} placeholder="e.g. 0300 1234567" />
            </Field>
            <Field label="Payment QR image URL" hint="Link to the QR image from your bank / wallet app.">
              <Input disabled={!isOwner} type="url" value={form.paymentQrUrl ?? ''} onChange={(e) => setForm({ ...form, paymentQrUrl: e.target.value })} />
            </Field>
            <Field label="Instructions for guests (optional)">
              <Input disabled={!isOwner} maxLength={300} value={form.paymentInstructions ?? ''} onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })} placeholder="e.g. Use 'Send money' in any banking app" />
            </Field>
            {isOwner && (
              <Button type="submit" loading={saving}>
                Save
              </Button>
            )}
          </form>
        </Card>
        <Card title="How it works">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
            <li>The guest taps <b>Pay the bill</b> and picks Cash or Scan & pay.</li>
            <li>Cash: the waiter screen shows “Collect cash — Table 5”. The waiter taps <b>Cash received</b>.</li>
            <li>Scan & pay: the guest sees your QR / account, pays, and enters the transaction ID.</li>
            <li>The waiter checks it in your bank or wallet app, then taps <b>Payment received</b> (or Reject if it didn’t arrive).</li>
            <li>The table is freed. Digital payers get your current loyalty offer on their phone.</li>
          </ol>
          <p className="mt-4 text-xs text-slate-500">Automatic gateway payments (JazzCash / Easypaisa / Safepay merchant) can be plugged in later without changing this flow for guests.</p>
        </Card>
      </div>
    </>
  );
}
