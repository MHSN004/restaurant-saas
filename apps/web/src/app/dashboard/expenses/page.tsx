'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatPKR, rupeesToPaisa, type ExpenseDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useRequireRole } from '@/lib/auth';
import { isoToday, monthStart, shortDate } from '@/lib/dates';
import { PageHeader } from '@/components/AppShell';
import { Alert, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner } from '@/components/ui';

interface Draft {
  id?: string;
  category: string;
  description: string;
  amountRupees: string;
  spentOn: string;
}

export default function ExpensesPage() {
  const { user } = useRequireRole(['OWNER']);
  const [month, setMonth] = useState(isoToday().slice(0, 7));
  const [category, setCategory] = useState('');
  const [data, setData] = useState<{ expenses: ExpenseDto[]; total: number; categories: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newCategory, setNewCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const range = () => {
    const from = monthStart(`${month}-01`);
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 1);
    d.setUTCDate(0);
    return { from, to: d.toISOString().slice(0, 10) };
  };

  const load = useCallback(async () => {
    const { from, to } = range();
    try {
      setData(await api(`/expenses?from=${from}&to=${to}${category ? `&category=${encodeURIComponent(category)}` : ''}`));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, category]);

  useEffect(() => {
    if (user) load();
  }, [load, user]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || saving) return;
    const amount = Number(draft.amountRupees);
    if (!(amount > 0)) return setFormError('Enter an amount.');
    const cat = draft.category === '__new' ? newCategory.trim() : draft.category;
    if (cat.length < 2) return setFormError('Choose or type a category.');
    setSaving(true);
    setFormError(null);
    const body = { category: cat, description: draft.description.trim() || null, amount: rupeesToPaisa(amount), spentOn: draft.spentOn };
    try {
      if (draft.id) await api(`/expenses/${draft.id}`, { method: 'PATCH', body });
      else await api('/expenses', { method: 'POST', body });
      setDraft(null);
      setNewCategory('');
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (x: ExpenseDto) => {
    if (!window.confirm(`Delete ${x.category} — ${formatPKR(x.amount)}?`)) return;
    try {
      await api(`/expenses/${x.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (!user || !data) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Record what you spend so your profit is accurate."
        actions={<Button onClick={() => { setFormError(null); setDraft({ category: data.categories[0] ?? 'Ingredients', description: '', amountRupees: '', spentOn: isoToday() }); }}>+ Add expense</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value || isoToday().slice(0, 7))} className="!w-44" aria-label="Month" />
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="!w-48" aria-label="Category">
          <option value="">All categories</option>
          {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <span className="ml-auto text-sm text-slate-600">
          Total: <b className="text-slate-900">{formatPKR(data.total)}</b>
        </span>
      </div>

      <Card>
        {data.expenses.length === 0 ? (
          <EmptyState title="No expenses this month">Add rent, salaries, ingredients and bills to see your real profit.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.expenses.map((x) => (
              <li key={x.id} className="flex items-center gap-3 py-3">
                <div className="w-16 shrink-0 text-xs text-slate-500">{shortDate(x.spentOn)}</div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{x.category}</p>
                  {x.description && <p className="truncate text-xs text-slate-500">{x.description}</p>}
                </div>
                <p className="font-semibold">{formatPKR(x.amount)}</p>
                <div className="flex">
                  <Button variant="ghost" onClick={() => { setFormError(null); setDraft({ id: x.id, category: x.category, description: x.description ?? '', amountRupees: String(x.amount / 100), spentOn: x.spentOn }); }}>Edit</Button>
                  <Button variant="ghost" className="!text-rose-600" onClick={() => remove(x)}>Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={!!draft} title={draft?.id ? 'Edit expense' : 'Add expense'} onClose={() => !saving && setDraft(null)}>
        {draft && (
          <form onSubmit={save} className="space-y-3">
            {formError && <Alert>{formError}</Alert>}
            <Field label="Category">
              <Select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                <option value="__new">+ New category…</option>
              </Select>
            </Field>
            {draft.category === '__new' && (
              <Field label="New category name">
                <Input maxLength={40} value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="e.g. Generator diesel" />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount (Rs)">
                <Input required type="number" min={1} step="1" inputMode="decimal" value={draft.amountRupees} onChange={(e) => setDraft({ ...draft, amountRupees: e.target.value })} />
              </Field>
              <Field label="Date">
                <Input required type="date" max={isoToday()} value={draft.spentOn} onChange={(e) => setDraft({ ...draft, spentOn: e.target.value })} />
              </Field>
            </div>
            <Field label="Note (optional)">
              <Input maxLength={200} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>Save</Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
