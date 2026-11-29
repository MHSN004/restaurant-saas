'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatPKR, rupeesToPaisa, type CategoryDto, type MenuItemDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Spinner, cx } from '@/components/ui';

interface GroupDraft {
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: { name: string; priceRupees: string; isAvailable: boolean }[];
}
interface ItemDraft {
  id?: string;
  categoryId: string;
  name: string;
  description: string;
  priceRupees: string;
  imageUrl: string;
  isFeatured: boolean;
  isAvailable: boolean;
  groups: GroupDraft[];
}

const toDraft = (i: MenuItemDto): ItemDraft => ({
  id: i.id,
  categoryId: i.categoryId,
  name: i.name,
  description: i.description ?? '',
  priceRupees: String(i.price / 100),
  imageUrl: i.imageUrl ?? '',
  isFeatured: i.isFeatured,
  isAvailable: i.isAvailable,
  groups: i.modifierGroups.map((g) => ({
    name: g.name,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    modifiers: g.modifiers.map((m) => ({ name: m.name, priceRupees: String(m.priceDelta / 100), isAvailable: m.isAvailable })),
  })),
});

export default function MenuPage() {
  const [cats, setCats] = useState<CategoryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newCat, setNewCat] = useState('');
  const [draft, setDraft] = useState<ItemDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCats(await api<CategoryDto[]>('/menu'));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
      setCats((c) => c ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const addCategory = (e: FormEvent) => {
    e.preventDefault();
    if (!newCat.trim()) return;
    run(async () => {
      await api('/menu/categories', { method: 'POST', body: { name: newCat.trim(), sortOrder: cats?.length ?? 0 } });
      setNewCat('');
    });
  };

  const saveItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || saving) return;
    const price = Number(draft.priceRupees);
    if (!Number.isFinite(price) || price < 0) return setFormError('Enter a valid price.');
    setSaving(true);
    setFormError(null);
    const body = {
      categoryId: draft.categoryId,
      name: draft.name,
      description: draft.description.trim() || null,
      price: rupeesToPaisa(price),
      imageUrl: draft.imageUrl.trim() || null,
      isFeatured: draft.isFeatured,
      isAvailable: draft.isAvailable,
      modifierGroups: draft.groups.map((g) => ({
        name: g.name,
        minSelect: Number(g.minSelect),
        maxSelect: Number(g.maxSelect),
        modifiers: g.modifiers.map((m) => ({ name: m.name, priceDelta: rupeesToPaisa(Number(m.priceRupees) || 0), isAvailable: m.isAvailable })),
      })),
    };
    try {
      if (draft.id) await api(`/menu/items/${draft.id}`, { method: 'PATCH', body });
      else await api('/menu/items', { method: 'POST', body });
      setDraft(null);
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const updateGroup = (gi: number, patch: Partial<GroupDraft>) =>
    setDraft((d) => (d ? { ...d, groups: d.groups.map((g, i) => (i === gi ? { ...g, ...patch } : g)) } : d));

  if (!cats) return <Spinner />;

  return (
    <>
      <PageHeader
        title="Menu"
        description="Prices are in rupees. Featured items appear in the Favourites strip on the guest menu."
        actions={
          cats.length > 0 && (
            <Button
              onClick={() => {
                setFormError(null);
                setDraft({ categoryId: cats[0].id, name: '', description: '', priceRupees: '', imageUrl: '', isFeatured: false, isAvailable: true, groups: [] });
              }}
            >
              + Add item
            </Button>
          )
        }
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <Card className="mb-4">
        <form onSubmit={addCategory} className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="New category, e.g. Starters" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={60} />
          <Button type="submit" variant="secondary" disabled={!newCat.trim()}>
            Add category
          </Button>
        </form>
      </Card>

      {cats.length === 0 && <EmptyState title="Start with a category">Add one above, e.g. “Starters”, “Mains”, “Drinks”.</EmptyState>}

      <div className="space-y-4">
        {cats.map((c, idx) => (
          <Card
            key={c.id}
            title={
              <span className="flex items-center gap-2">
                {c.name}
                {!c.isActive && <Badge tone="red">Hidden</Badge>}
              </span>
            }
            actions={
              <div className="flex flex-wrap gap-1">
                <Button variant="ghost" disabled={idx === 0} onClick={() => run(() => reorder(cats, idx, -1))} aria-label="Move up">
                  ↑
                </Button>
                <Button variant="ghost" disabled={idx === cats.length - 1} onClick={() => run(() => reorder(cats, idx, 1))} aria-label="Move down">
                  ↓
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    const name = window.prompt('Rename category', c.name);
                    if (name?.trim()) run(() => api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { name: name.trim() } }));
                  }}
                >
                  Rename
                </Button>
                <Button variant="ghost" onClick={() => run(() => api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } }))}>
                  {c.isActive ? 'Hide' : 'Show'}
                </Button>
                {c.items.length === 0 && (
                  <Button variant="ghost" className="!text-rose-600" onClick={() => window.confirm(`Delete ${c.name}?`) && run(() => api(`/menu/categories/${c.id}`, { method: 'DELETE' }))}>
                    Delete
                  </Button>
                )}
              </div>
            }
          >
            {c.items.length === 0 ? (
              <p className="text-sm text-slate-500">No items yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {c.items.map((i) => (
                  <li key={i.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={cx('font-medium', !i.isAvailable && 'text-slate-400 line-through')}>{i.name}</p>
                        {i.isFeatured && <Badge tone="amber">⭐ Featured</Badge>}
                        {!i.isAvailable && <Badge tone="red">Sold out</Badge>}
                        {i.modifierGroups.length > 0 && <Badge>{i.modifierGroups.length} option group(s)</Badge>}
                      </div>
                      <p className="text-sm text-slate-600">{formatPKR(i.price)}</p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="secondary" onClick={() => run(() => api(`/menu/items/${i.id}/availability`, { method: 'PATCH', body: { isAvailable: !i.isAvailable } }))}>
                        {i.isAvailable ? 'Mark sold out' : 'Back in stock'}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setFormError(null);
                          setDraft(toDraft(i));
                        }}
                      >
                        Edit
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>

      <Modal open={!!draft} title={draft?.id ? 'Edit item' : 'New item'} onClose={() => !saving && setDraft(null)}>
        {draft && (
          <form onSubmit={saveItem} className="space-y-4">
            {formError && <Alert>{formError}</Alert>}
            <Field label="Name">
              <Input required maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Price (Rs)">
                <Input required type="number" min={0} step="1" inputMode="decimal" value={draft.priceRupees} onChange={(e) => setDraft({ ...draft, priceRupees: e.target.value })} />
              </Field>
              <Field label="Category">
                <Select value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Description (optional)">
              <Input maxLength={400} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <Field label="Image URL (optional)" hint="Paste a link to a photo. Uploads are coming later.">
              <Input type="url" value={draft.imageUrl} onChange={(e) => setDraft({ ...draft, imageUrl: e.target.value })} />
            </Field>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={draft.isFeatured} onChange={(e) => setDraft({ ...draft, isFeatured: e.target.checked })} /> Featured
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={draft.isAvailable} onChange={(e) => setDraft({ ...draft, isAvailable: e.target.checked })} /> Available
              </label>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold">Options (size, extras…)</p>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDraft({ ...draft, groups: [...draft.groups, { name: '', minSelect: 0, maxSelect: 1, modifiers: [{ name: '', priceRupees: '0', isAvailable: true }] }] })}
                >
                  + Option group
                </Button>
              </div>
              <div className="space-y-3">
                {draft.groups.map((g, gi) => (
                  <div key={gi} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                    <div className="grid grid-cols-6 gap-2">
                      <Input className="col-span-6 sm:col-span-3" required placeholder="Group name, e.g. Size" value={g.name} onChange={(e) => updateGroup(gi, { name: e.target.value })} />
                      <label className="col-span-3 text-xs sm:col-span-1">
                        Min
                        <Input type="number" min={0} max={20} value={g.minSelect} onChange={(e) => updateGroup(gi, { minSelect: Number(e.target.value) })} />
                      </label>
                      <label className="col-span-3 text-xs sm:col-span-1">
                        Max
                        <Input type="number" min={1} max={20} value={g.maxSelect} onChange={(e) => updateGroup(gi, { maxSelect: Number(e.target.value) })} />
                      </label>
                      <button type="button" className="col-span-6 text-xs text-rose-600 sm:col-span-1" onClick={() => setDraft({ ...draft, groups: draft.groups.filter((_, i) => i !== gi) })}>
                        Remove
                      </button>
                    </div>
                    <div className="mt-2 space-y-2">
                      {g.modifiers.map((m, mi) => (
                        <div key={mi} className="flex gap-2">
                          <Input
                            required
                            placeholder="Option, e.g. Large"
                            value={m.name}
                            onChange={(e) => updateGroup(gi, { modifiers: g.modifiers.map((x, i) => (i === mi ? { ...x, name: e.target.value } : x)) })}
                          />
                          <Input
                            className="!w-28"
                            type="number"
                            min={0}
                            placeholder="+Rs"
                            value={m.priceRupees}
                            onChange={(e) => updateGroup(gi, { modifiers: g.modifiers.map((x, i) => (i === mi ? { ...x, priceRupees: e.target.value } : x)) })}
                          />
                          <button
                            type="button"
                            className="px-2 text-slate-400 hover:text-rose-600"
                            disabled={g.modifiers.length === 1}
                            onClick={() => updateGroup(gi, { modifiers: g.modifiers.filter((_, i) => i !== mi) })}
                            aria-label="Remove option"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="text-xs font-medium text-brand-700"
                        onClick={() => updateGroup(gi, { modifiers: [...g.modifiers, { name: '', priceRupees: '0', isAvailable: true }] })}
                      >
                        + Add option
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              {draft.id ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="!text-rose-600"
                  onClick={async () => {
                    if (!window.confirm(`Delete ${draft.name}?`)) return;
                    try {
                      await api(`/menu/items/${draft.id}`, { method: 'DELETE' });
                      setDraft(null);
                      load();
                    } catch (err) {
                      setFormError(errorMessage(err));
                    }
                  }}
                >
                  Delete
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setDraft(null)} disabled={saving}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  Save
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

async function reorder(cats: CategoryDto[], idx: number, dir: -1 | 1) {
  const a = cats[idx];
  const b = cats[idx + dir];
  await Promise.all([
    api(`/menu/categories/${a.id}`, { method: 'PATCH', body: { sortOrder: idx + dir } }),
    api(`/menu/categories/${b.id}`, { method: 'PATCH', body: { sortOrder: idx } }),
  ]);
}
