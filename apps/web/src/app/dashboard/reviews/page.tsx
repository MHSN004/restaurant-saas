'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatPKR, type ReviewSummaryDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/AppShell';
import { Alert, Card, EmptyState, Select, Spinner, Stat, cx, formatDate } from '@/components/ui';

function stars(n: number) {
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

export default function ReviewsPage() {
  const [data, setData] = useState<ReviewSummaryDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [lowOnly, setLowOnly] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    try {
      setData(await api<ReviewSummaryDto>(`/reviews?days=${days}${lowOnly ? '&low=true' : ''}`));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [days, lowOnly]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Reviews"
        description="Guests rate food and service separately after paying. Low ratings (1–2★) are highlighted."
        actions={
          <div className="flex gap-2">
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period" className="w-36">
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </Select>
            <Select value={lowOnly ? 'low' : 'all'} onChange={(e) => setLowOnly(e.target.value === 'low')} aria-label="Filter" className="w-36">
              <option value="all">All reviews</option>
              <option value="low">Low ratings only</option>
            </Select>
          </div>
        }
      />
      {error && <Alert>{error}</Alert>}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Reviews" value={data.count} />
            <Stat label="Food" value={data.avgFood !== null ? `${data.avgFood} ★` : '—'} />
            <Stat label="Service" value={data.avgService !== null ? `${data.avgService} ★` : '—'} />
            <Stat label="Need attention" value={data.lowCount} tone={data.lowCount > 0 ? 'amber' : undefined} />
          </div>
          <Card>
            {data.reviews.length === 0 ? (
              <EmptyState title={lowOnly ? 'No low ratings 🎉' : 'No reviews yet'}>Reviews appear here after guests pay and rate their visit.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.reviews.map((r) => {
                  const low = r.foodRating <= 2 || r.serviceRating <= 2;
                  return (
                    <li key={r.id} className={cx('py-3', low && '-mx-3 rounded-lg bg-rose-50 px-3')}>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-medium">
                          Table {r.tableLabel} · {formatPKR(r.billTotal)}
                        </span>
                        <span className="text-xs text-slate-500">{formatDate(r.createdAt)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-4 text-sm">
                        <span className={r.foodRating <= 2 ? 'font-semibold text-rose-700' : 'text-amber-600'}>Food {stars(r.foodRating)}</span>
                        <span className={r.serviceRating <= 2 ? 'font-semibold text-rose-700' : 'text-amber-600'}>Service {stars(r.serviceRating)}</span>
                      </div>
                      {r.comment && <p className="mt-1 text-sm text-slate-700">“{r.comment}”</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
