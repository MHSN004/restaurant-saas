'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { RestaurantDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/AppShell';
import { Alert, Button, Card, Field, Input, Spinner } from '@/components/ui';

export default function BrandingPage() {
  const [form, setForm] = useState<{ name: string; logoUrl: string; primaryColor: string; accentColor: string; phone: string; address: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<RestaurantDto>('/restaurant')
      .then((r) =>
        setForm({
          name: r.name,
          logoUrl: r.logoUrl ?? '',
          primaryColor: r.primaryColor,
          accentColor: r.accentColor,
          phone: r.phone ?? '',
          address: r.address ?? '',
        }),
      )
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api('/restaurant/branding', {
        method: 'PATCH',
        body: {
          name: form.name,
          logoUrl: form.logoUrl.trim() || null,
          primaryColor: form.primaryColor,
          accentColor: form.accentColor,
          phone: form.phone.trim() || null,
          address: form.address.trim() || null,
        },
      });
      setNotice('Saved. Guests will see the new look next time they open the menu.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!form) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <>
      <PageHeader title="Branding" description="Your logo and colours appear on the guest menu and order screens." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Look & details">
          <form onSubmit={save} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            {notice && <Alert tone="success">{notice}</Alert>}
            <Field label="Restaurant name">
              <Input required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Logo URL" hint="Link to a square image (PNG/JPG). File uploads are coming later.">
              <Input type="url" value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {(['primaryColor', 'accentColor'] as const).map((key) => (
                <Field key={key} label={key === 'primaryColor' ? 'Main colour' : 'Accent colour'}>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={form[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value.toUpperCase() })}
                      className="h-10 w-12 cursor-pointer rounded border-0 bg-transparent"
                      aria-label={key}
                    />
                    <Input value={form[key]} maxLength={7} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                  </div>
                </Field>
              ))}
            </div>
            <Field label="Phone">
              <Input value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Address">
              <Input value={form.address} maxLength={200} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Button type="submit" loading={saving}>
              Save
            </Button>
          </form>
        </Card>

        <Card title="Preview">
          <div className="mx-auto w-full max-w-xs overflow-hidden rounded-3xl bg-slate-50 shadow ring-1 ring-slate-200">
            <div className="flex items-center gap-3 bg-white p-4">
              {form.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={form.logoUrl} alt="" className="h-10 w-10 rounded-xl object-cover" />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl font-bold text-white" style={{ background: form.primaryColor }}>
                  {form.name.charAt(0)}
                </div>
              )}
              <div>
                <p className="font-semibold">{form.name || 'Your restaurant'}</p>
                <p className="text-xs text-slate-500">Table 5</p>
              </div>
            </div>
            <div className="space-y-2 p-4">
              <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
                <p className="text-sm font-medium">Chicken Karahi</p>
                <p className="text-sm font-semibold" style={{ color: form.primaryColor }}>
                  Rs 1,450
                </p>
              </div>
              <span className="inline-block rounded-full px-2 py-0.5 text-xs font-semibold text-white" style={{ background: form.accentColor }}>
                ⭐ Favourite
              </span>
              <div className="mt-2 rounded-2xl py-3 text-center text-sm font-semibold text-white" style={{ background: form.primaryColor }}>
                View order · Rs 1,450
              </div>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
