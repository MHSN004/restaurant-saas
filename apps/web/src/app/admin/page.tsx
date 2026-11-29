'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PLANS, type Plan } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { SUB_TONE, type AdminRestaurant, type AdminStats } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner, Stat, formatDate } from '@/components/ui';

const emptyForm = {
  name: '',
  slug: '',
  plan: 'STARTER' as Plan,
  trialDays: 14,
  phone: '',
  ownerName: '',
  ownerEmail: '',
  ownerPassword: '',
};

function slugify(v: string) {
  return v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

export default function AdminRestaurantsPage() {
  const [items, setItems] = useState<AdminRestaurant[] | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [slugEdited, setSlugEdited] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    try {
      const [list, s] = await Promise.all([
        api<AdminRestaurant[]>(`/admin/restaurants${q ? `?search=${encodeURIComponent(q)}` : ''}`),
        api<AdminStats>('/admin/stats'),
      ]);
      setItems(list);
      setStats(s);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
      setItems((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search, load]);

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError(null);
    try {
      await api('/admin/restaurants', {
        method: 'POST',
        body: {
          name: form.name,
          slug: form.slug,
          plan: form.plan,
          trialDays: Number(form.trialDays),
          phone: form.phone || undefined,
          owner: { name: form.ownerName, email: form.ownerEmail, password: form.ownerPassword },
        },
      });
      setCreating(false);
      setForm(emptyForm);
      setSlugEdited(false);
      setNotice(`${form.name} is ready. The owner can now sign in with ${form.ownerEmail}.`);
      await load(search.trim());
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (r: AdminRestaurant) => {
    const next = r.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (next === 'SUSPENDED' && !window.confirm(`Suspend ${r.name}? All its staff will be signed out immediately.`)) return;
    setBusyId(r.id);
    try {
      await api(`/admin/restaurants/${r.id}/status`, { method: 'PATCH', body: { status: next } });
      await load(search.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Restaurants"
        description="Onboard restaurants, track their plans and suspend or reactivate accounts."
        actions={<Button onClick={() => setCreating(true)}>+ New restaurant</Button>}
      />

      {stats && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Active" value={stats.restaurants.active} />
          <Stat label="Suspended" value={stats.restaurants.suspended} />
          <Stat label="On trial" value={stats.subscriptions.trial} />
          <Stat label="Pending payments" value={stats.pendingPayments} tone={stats.pendingPayments > 0 ? 'amber' : undefined} />
        </div>
      )}

      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <Card
        actions={
          <Input
            placeholder="Search name or URL…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:w-64"
            aria-label="Search restaurants"
          />
        }
        title="All restaurants"
      >
        {items === null ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState title={search ? 'No matches' : 'No restaurants yet'}>
            {search ? 'Try a different search.' : 'Create the first restaurant to get started.'}
          </EmptyState>
        ) : (
          <>
            {/* Mobile cards */}
            <ul className="space-y-3 md:hidden">
              {items.map((r) => (
                <li key={r.id} className="rounded-xl p-4 ring-1 ring-slate-200">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{r.name}</p>
                      <p className="text-xs text-slate-500">/{r.slug}</p>
                    </div>
                    <Badge tone={r.status === 'ACTIVE' ? 'green' : 'red'}>{r.status}</Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600">
                    {r.subscription && <Badge tone={SUB_TONE[r.subscription.status]}>{r.subscription.plan} · {r.subscription.status}</Badge>}
                    <span>{r._count.users} staff</span>
                  </div>
                  <Button
                    variant={r.status === 'ACTIVE' ? 'secondary' : 'primary'}
                    className="mt-3 w-full"
                    loading={busyId === r.id}
                    onClick={() => toggleStatus(r)}
                  >
                    {r.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                  </Button>
                </li>
              ))}
            </ul>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Restaurant</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Plan</th>
                    <th className="py-2 pr-4">Renews / trial ends</th>
                    <th className="py-2 pr-4">Staff</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 pr-4">
                        <p className="font-medium">{r.name}</p>
                        <p className="text-xs text-slate-500">/{r.slug} · joined {formatDate(r.createdAt)}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge tone={r.status === 'ACTIVE' ? 'green' : 'red'}>{r.status}</Badge>
                      </td>
                      <td className="py-3 pr-4">
                        {r.subscription ? (
                          <Badge tone={SUB_TONE[r.subscription.status]}>
                            {r.subscription.plan} · {r.subscription.status}
                          </Badge>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 pr-4 text-slate-600">
                        {formatDate(r.subscription?.currentPeriodEnd ?? r.subscription?.trialEndsAt)}
                      </td>
                      <td className="py-3 pr-4 text-slate-600">{r._count.users}</td>
                      <td className="py-3 text-right">
                        <Button
                          variant={r.status === 'ACTIVE' ? 'secondary' : 'primary'}
                          loading={busyId === r.id}
                          onClick={() => toggleStatus(r)}
                        >
                          {r.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Modal open={creating} title="New restaurant" onClose={() => !saving && setCreating(false)}>
        <form onSubmit={onCreate} className="space-y-4">
          {formError && <Alert>{formError}</Alert>}
          <Field label="Restaurant name">
            <Input
              required
              value={form.name}
              onChange={(e) =>
                setForm((f) => ({ ...f, name: e.target.value, slug: slugEdited ? f.slug : slugify(e.target.value) }))
              }
            />
          </Field>
          <Field label="URL name" hint="Used in links. Lowercase letters, numbers and hyphens.">
            <Input
              required
              value={form.slug}
              onChange={(e) => {
                setSlugEdited(true);
                setForm((f) => ({ ...f, slug: slugify(e.target.value) }));
              }}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Plan">
              <Select value={form.plan} onChange={(e) => setForm((f) => ({ ...f, plan: e.target.value as Plan }))}>
                {PLANS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Free trial (days)">
              <Input
                type="number"
                min={0}
                max={90}
                value={form.trialDays}
                onChange={(e) => setForm((f) => ({ ...f, trialDays: Number(e.target.value) }))}
              />
            </Field>
          </div>
          <Field label="Phone (optional)">
            <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
          </Field>
          <div className="border-t border-slate-200 pt-4">
            <p className="mb-3 text-sm font-semibold text-slate-700">Owner account</p>
            <div className="space-y-3">
              <Field label="Owner name">
                <Input required value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} />
              </Field>
              <Field label="Owner email">
                <Input
                  type="email"
                  required
                  value={form.ownerEmail}
                  onChange={(e) => setForm((f) => ({ ...f, ownerEmail: e.target.value }))}
                />
              </Field>
              <Field label="Temporary password" hint="At least 8 characters. Share it with the owner securely.">
                <Input
                  type="text"
                  required
                  minLength={8}
                  value={form.ownerPassword}
                  onChange={(e) => setForm((f) => ({ ...f, ownerPassword: e.target.value }))}
                />
              </Field>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreating(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create restaurant
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
