'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatPKR, type MenuItemDto } from '@rs/shared';
import { unitPriceFor } from '@/lib/cart';
import { Button, Modal, cx } from './ui';

/** Choose options + quantity for one item. Enforces each group's min/max before "Add". */
export function ItemOptionsSheet({
  item,
  onClose,
  onAdd,
  accent = '#0f766e',
}: {
  item: MenuItemDto | null;
  onClose: () => void;
  onAdd: (item: MenuItemDto, modifierIds: string[], quantity: number, notes?: string) => void;
  accent?: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!item) return;
    // Preselect the first option of required single-choice groups.
    setSelected(
      item.modifierGroups
        .filter((g) => g.minSelect >= 1 && g.maxSelect === 1)
        .map((g) => g.modifiers.find((m) => m.isAvailable)?.id)
        .filter((x): x is string => !!x),
    );
    setQty(1);
    setNotes('');
  }, [item]);

  const problems = useMemo(() => {
    if (!item) return [];
    return item.modifierGroups
      .map((g) => {
        const n = g.modifiers.filter((m) => selected.includes(m.id)).length;
        if (n < g.minSelect) return `Choose ${g.minSelect === 1 ? 'one' : `at least ${g.minSelect}`} for ${g.name}`;
        if (n > g.maxSelect) return `Choose at most ${g.maxSelect} for ${g.name}`;
        return null;
      })
      .filter((x): x is string => !!x);
  }, [item, selected]);

  if (!item) return null;

  const toggle = (groupId: string, modId: string) => {
    const g = item.modifierGroups.find((x) => x.id === groupId)!;
    const groupIds = g.modifiers.map((m) => m.id);
    setSelected((prev) => {
      if (g.maxSelect === 1) return [...prev.filter((id) => !groupIds.includes(id)), modId];
      if (prev.includes(modId)) return prev.filter((id) => id !== modId);
      const inGroup = prev.filter((id) => groupIds.includes(id)).length;
      return inGroup >= g.maxSelect ? prev : [...prev, modId];
    });
  };

  const unit = unitPriceFor(item, selected);

  return (
    <Modal open title={item.name} onClose={onClose}>
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.imageUrl} alt="" className="mb-3 h-44 w-full rounded-xl object-cover" />
      )}
      {item.description && <p className="mb-4 text-sm text-slate-600">{item.description}</p>}

      <div className="space-y-5">
        {item.modifierGroups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-semibold">
              <span>{g.name}</span>
              <span className="text-xs font-normal text-slate-500">
                {g.minSelect > 0 ? 'Required' : 'Optional'}
                {g.maxSelect > 1 ? ` · up to ${g.maxSelect}` : ''}
              </span>
            </legend>
            <div className="space-y-2">
              {g.modifiers.map((m) => {
                const on = selected.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!m.isAvailable}
                    onClick={() => toggle(g.id, m.id)}
                    className={cx(
                      'flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm ring-1 transition',
                      on ? 'ring-2' : 'ring-slate-200 hover:bg-slate-50',
                      !m.isAvailable && 'cursor-not-allowed opacity-50',
                    )}
                    style={on ? { boxShadow: `inset 0 0 0 2px ${accent}` } : undefined}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cx('flex h-4 w-4 items-center justify-center border', g.maxSelect === 1 ? 'rounded-full' : 'rounded')}
                        style={on ? { background: accent, borderColor: accent } : undefined}
                      >
                        {on && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                      </span>
                      {m.name}
                      {!m.isAvailable && <span className="text-xs text-slate-500">(unavailable)</span>}
                    </span>
                    {m.priceDelta > 0 && <span className="text-slate-500">+{formatPKR(m.priceDelta)}</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        <label className="block">
          <span className="mb-1 block text-sm font-semibold">Special instructions</span>
          <input
            value={notes}
            maxLength={200}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. less spicy"
            className="block w-full rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 focus:outline-none focus:ring-2"
          />
        </label>
      </div>

      <div className="sticky bottom-0 -mx-5 mt-5 flex items-center gap-3 border-t border-slate-100 bg-white px-5 pt-4">
        <div className="flex items-center rounded-full ring-1 ring-slate-300">
          <button type="button" className="h-10 w-10 text-lg" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease">
            −
          </button>
          <span className="w-8 text-center font-semibold" aria-live="polite">
            {qty}
          </span>
          <button type="button" className="h-10 w-10 text-lg" onClick={() => setQty((q) => Math.min(50, q + 1))} aria-label="Increase">
            +
          </button>
        </div>
        <Button
          className="flex-1 !py-3"
          style={{ background: accent }}
          disabled={problems.length > 0 || !item.isAvailable}
          title={problems[0]}
          onClick={() => onAdd(item, selected, qty, notes.trim() || undefined)}
        >
          {problems.length > 0 ? problems[0] : `Add · ${formatPKR(unit * qty)}`}
        </Button>
      </div>
    </Modal>
  );
}
