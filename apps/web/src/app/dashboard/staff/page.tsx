'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ROLE_LABELS, Roles, STAFF_ROLES, type StaffRole } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { StaffMember } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner, formatDate } from '@/components/ui';

const emptyForm = { name: '', email: '', password: '', role: 'WAITER' as StaffRole };

export default function StaffPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<StaffMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const isOwner = user?.role === Roles.OWNER;
  const assignable = STAFF_ROLES.filter((r) => isOwner || r !== Roles.MANAGER);

  const load = useCallback(async () => {
    try {
      setItems(await api<StaffMember[]>('/staff'));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
      setItems((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError(null);
    try {
      await api('/staff', { method: 'POST', body: form });
      setAdding(false);
      setForm(emptyForm);
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const canEdit = (m: StaffMember) =>
    m.role !== Roles.OWNER && m.id !== user?.id && (isOwner || m.role !== Roles.MANAGER);

  const toggleActive = async (m: StaffMember) => {
    if (m.isActive && !window.confirm(`Deactivate ${m.name}? They will be signed out immediately.`)) return;
    setBusy(m.id);
    try {
      await api(`/staff/${m.id}`, { method: 'PATCH', body: { isActive: !m.isActive } });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Staff"
        description="Add managers, waiters and kitchen staff. Each person signs in with their own email."
        actions={<Button onClick={() => setAdding(true)}>+ Add staff</Button>}
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      <Card>
        {items === null ? (
          <Spinner />
        ) : items.length <= 1 ? (
          <EmptyState title="Only you so far">Add your team so they can use the kitchen and waiter screens.</EmptyState>
        ) : null}
        {items && items.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {items.map((m) => (
              <li key={m.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{m.name}</p>
                    <Badge tone={m.role === 'OWNER' ? 'blue' : 'slate'}>{ROLE_LABELS[m.role]}</Badge>
                    {!m.isActive && <Badge tone="red">Inactive</Badge>}
                  </div>
                  <p className="truncate text-xs text-slate-500">
                    {m.email} · last sign-in {formatDate(m.lastLoginAt)}
                  </p>
                </div>
                {canEdit(m) && (
                  <Button variant={m.isActive ? 'secondary' : 'primary'} loading={busy === m.id} onClick={() => toggleActive(m)}>
                    {m.isActive ? 'Deactivate' : 'Reactivate'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={adding} title="Add staff member" onClose={() => !saving && setAdding(false)}>
        <form onSubmit={onAdd} className="space-y-4">
          {formError && <Alert>{formError}</Alert>}
          <Field label="Full name">
            <Input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
          <Field label="Email">
            <Input type="email" required value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as StaffRole }))}>
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Temporary password" hint="At least 8 characters.">
            <Input
              type="text"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdding(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Add
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
