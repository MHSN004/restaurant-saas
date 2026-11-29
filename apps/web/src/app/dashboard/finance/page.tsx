'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatPKR, type FinanceSummaryDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useRequireRole } from '@/lib/auth';
import { RANGE_PRESETS, shortDate } from '@/lib/dates';
import { PageHeader } from '@/components/AppShell';
import { Alert, Card, Input, Spinner, Stat, cx } from '@/components/ui';

export default function FinancePage() {
  const { user } = useRequireRole(['OWNER']);
  const [preset, setPreset] = useState<string>('30d');
  const [range, setRange] = useState(RANGE_PRESETS[2].range());
  const [data, setData] = useState<FinanceSummaryDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setData(null);
    try {
      setData(await api<FinanceSummaryDto>(`/finance/summary?from=${range.from}&to=${range.to}`));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [range]);

  useEffect(() => {
    if (user) load();
  }, [load, user]);

  if (!user) return <Spinner />;
  const maxDay = data ? Math.max(1, ...data.daily.map((d) => Math.max(d.revenue, d.expenses))) : 1;
  const profitable = (data?.netProfit ?? 0) >= 0;

  return (
    <>
      <PageHeader title="Finances" description="Income from paid bills, your expenses, and what’s left." actions={<Link href="/dashboard/expenses" className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white">Manage expenses</Link>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {RANGE_PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => {
              setPreset(p.key);
              setRange(p.range());
            }}
            className={cx('rounded-full px-3 py-1.5 text-sm font-medium ring-1', preset === p.key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white ring-slate-300')}
          >
            {p.label}
          </button>
        ))}
        <div className="flex items-center gap-1 text-sm">
          <Input type="date" value={range.from} max={range.to} onChange={(e) => { setPreset('custom'); setRange({ ...range, from: e.target.value }); }} className="!w-40" aria-label="From" />
          <span>–</span>
          <Input type="date" value={range.to} min={range.from} onChange={(e) => { setPreset('custom'); setRange({ ...range, to: e.target.value }); }} className="!w-40" aria-label="To" />
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data ? (
        !error && <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Income" value={formatPKR(data.revenue)} />
            <Stat label="Expenses" value={formatPKR(data.expenses)} />
            <div className={cx('rounded-2xl p-4 shadow-sm ring-1', profitable ? 'bg-emerald-50 ring-emerald-200' : 'bg-rose-50 ring-rose-200')}>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Net profit</p>
              <p className={cx('mt-1 text-2xl font-semibold', profitable ? 'text-emerald-700' : 'text-rose-700')}>{formatPKR(data.netProfit)}</p>
            </div>
            <Stat label="Paid bills" value={`${data.bills} · avg ${formatPKR(data.averageBill)}`} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Income vs expenses by day" className="lg:col-span-2">
              <div className="mb-2 flex gap-4 text-xs text-slate-600">
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-brand-600" /> Income</span>
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Expenses</span>
              </div>
              <div className="overflow-x-auto">
                <div className="flex h-48 items-end gap-1" style={{ minWidth: data.daily.length * 18 }}>
                  {data.daily.map((d) => (
                    <div key={d.date} className="group relative flex h-full flex-1 flex-col justify-end" title={`${shortDate(d.date)} — income ${formatPKR(d.revenue)}, expenses ${formatPKR(d.expenses)}`}>
                      <div className="flex h-full items-end gap-px">
                        <div className="w-1/2 rounded-t bg-brand-600" style={{ height: `${(d.revenue / maxDay) * 100}%` }} />
                        <div className="w-1/2 rounded-t bg-rose-400" style={{ height: `${(d.expenses / maxDay) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-slate-500" style={{ minWidth: data.daily.length * 18 }}>
                  <span>{shortDate(data.from)}</span>
                  <span>{shortDate(data.to)}</span>
                </div>
              </div>
            </Card>

            <Card title="Breakdown">
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt>💵 Cash</dt><dd className="font-medium">{formatPKR(data.cashRevenue)}</dd></div>
                <div className="flex justify-between"><dt>📱 Digital</dt><dd className="font-medium">{formatPKR(data.digitalRevenue)}</dd></div>
                <div className="flex justify-between text-slate-500"><dt>Offer discounts given</dt><dd>{formatPKR(data.discounts)}</dd></div>
              </dl>
              <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">Expenses by category</p>
              {data.expensesByCategory.length === 0 ? (
                <p className="text-sm text-slate-500">No expenses in this period.</p>
              ) : (
                <ul className="space-y-2">
                  {data.expensesByCategory.map((c) => (
                    <li key={c.category}>
                      <div className="flex justify-between text-sm">
                        <span>{c.category}</span>
                        <span className="font-medium">{formatPKR(c.amount)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                        <div className="h-1.5 rounded-full bg-rose-400" style={{ width: `${(c.amount / Math.max(1, data.expenses)) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
