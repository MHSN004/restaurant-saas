'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatPKR } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import type { SubscriptionPaymentDto } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Select, Spinner, formatDate } from '@/components/ui';

type Filter = 'PENDING' | 'APPROVED' | 'REJECTED' | '';

const TONE = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' } as const;

export default function AdminPaymentsPage() {
  const [filter, setFilter] = useState<Filter>('PENDING');
  const [items, setItems] = useState<SubscriptionPaymentDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (f: Filter) => {
    setItems(null);
    try {
      setItems(await api<SubscriptionPaymentDto[]>(`/admin/subscription-payments${f ? `?status=${f}` : ''}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
      setItems([]);
    }
  }, []);

  useEffect(() => {
    load(filter);
  }, [filter, load]);

  const review = async (p: SubscriptionPaymentDto, decision: 'APPROVE' | 'REJECT') => {
    let note: string | undefined;
    if (decision === 'REJECT') {
      const input = window.prompt('Reason for rejecting (shown to the restaurant owner):');
      if (input === null) return;
      note = input.trim() || undefined;
    } else if (!window.confirm(`Approve ${formatPKR(p.amount)} from ${p.restaurant?.name} for ${p.months} month(s)?`)) {
      return;
    }
    setBusy(p.id);
    try {
      await api(`/admin/subscription-payments/${p.id}/review`, { method: 'POST', body: { decision, note } });
      await load(filter);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Subscription payments"
        description="Restaurants submit their transfer reference here. Check it in your account, then approve or reject."
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      <Card
        title="Payments"
        actions={
          <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="w-40" aria-label="Filter">
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="">All</option>
          </Select>
        }
      >
        {items === null ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState title={filter === 'PENDING' ? 'Nothing waiting for review' : 'No payments'} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{p.restaurant?.name ?? 'Restaurant'}</p>
                    <Badge tone={TONE[p.status]}>{p.status}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    <span className="font-semibold text-slate-900">{formatPKR(p.amount)}</span> · {p.plan} · {p.months}{' '}
                    month{p.months > 1 ? 's' : ''} · {p.method.replace('_', ' ')}
                  </p>
                  <p className="mt-0.5 break-all text-xs text-slate-500">
                    Ref: <span className="font-mono">{p.reference}</span> · submitted {formatDate(p.createdAt)}
                    {p.note ? ` · Note: ${p.note}` : ''}
                  </p>
                </div>
                {p.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => review(p, 'REJECT')} disabled={busy === p.id}>
                      Reject
                    </Button>
                    <Button onClick={() => review(p, 'APPROVE')} loading={busy === p.id}>
                      Approve
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
