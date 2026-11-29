'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import type { TableDto } from '@rs/shared';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/AppShell';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Spinner } from '@/components/ui';

function tableUrl(qrToken: string) {
  return `${window.location.origin}/t/${qrToken}`;
}

function QrImage({ value, size = 180 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(value, { width: size * 2, margin: 1, errorCorrectionLevel: 'M' }).then(setSrc).catch(() => setSrc(null));
  }, [value, size]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="QR code" width={size} height={size} /> : <div style={{ width: size, height: size }} className="animate-pulse rounded bg-slate-100" />;
}

export default function TablesPage() {
  const { user } = useAuth();
  const [tables, setTables] = useState<TableDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [bulk, setBulk] = useState({ prefix: 'T', from: 1, to: 10, seats: 4 });
  const [showBulk, setShowBulk] = useState(false);
  const [qrFor, setQrFor] = useState<TableDto | null>(null);
  const [printing, setPrinting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTables(await api<TableDto[]>('/tables'));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
      setTables((t) => t ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const addOne = (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    run(async () => {
      await api('/tables', { method: 'POST', body: { label: label.trim(), seats: 4 } });
      setLabel('');
    });
  };

  const addBulk = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const res = await api<{ created: number; skipped: number }>('/tables/bulk', { method: 'POST', body: bulk });
      setShowBulk(false);
      setNotice(`Created ${res.created} table(s)${res.skipped ? `, skipped ${res.skipped} that already existed` : ''}.`);
    });
  };

  if (!tables) return <Spinner />;
  const active = tables.filter((t) => t.isActive);

  if (printing) {
    return (
      <div>
        <div className="mb-4 flex gap-2 print:hidden">
          <Button onClick={() => window.print()}>Print</Button>
          <Button variant="secondary" onClick={() => setPrinting(false)}>
            Back
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3">
          {active.map((t) => (
            <div key={t.id} className="flex break-inside-avoid flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 p-4 text-center">
              <p className="text-sm font-medium text-slate-500">{user?.restaurant?.name}</p>
              <p className="mb-2 text-2xl font-bold">Table {t.label}</p>
              <QrImage value={tableUrl(t.qrToken)} size={160} />
              <p className="mt-2 text-xs text-slate-600">Scan to see the menu and order</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Tables & QR codes"
        description="Each table has its own QR code. Guests scan it to open the menu for that table."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setShowBulk(true)}>
              Add many
            </Button>
            <Button variant="secondary" disabled={active.length === 0} onClick={() => setPrinting(true)}>
              Print all QR codes
            </Button>
          </div>
        }
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <Card className="mb-4">
        <form onSubmit={addOne} className="flex flex-col gap-2 sm:flex-row">
          <Input placeholder="Table name, e.g. 12 or Terrace 3" maxLength={20} value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button type="submit" disabled={!label.trim()}>
            Add table
          </Button>
        </form>
      </Card>

      {tables.length === 0 ? (
        <EmptyState title="No tables yet">Add tables one by one, or use “Add many” to create T1–T10 in one go.</EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => (
            <div key={t.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <div className="flex items-center justify-between">
                <p className="text-lg font-semibold">{t.label}</p>
                <div className="flex gap-1">
                  {!t.isActive && <Badge tone="red">Inactive</Badge>}
                  {t.status !== 'AVAILABLE' && <Badge tone="blue">In use</Badge>}
                </div>
              </div>
              <p className="text-xs text-slate-500">{t.seats} seats</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setQrFor(t)}>
                  QR code
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => run(() => api(`/tables/${t.id}`, { method: 'PATCH', body: { isActive: !t.isActive } }))}
                >
                  {t.isActive ? 'Deactivate' : 'Activate'}
                </Button>
                <Button
                  variant="ghost"
                  className="!text-rose-600"
                  onClick={() => window.confirm(`Delete table ${t.label}?`) && run(() => api(`/tables/${t.id}`, { method: 'DELETE' }))}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={!!qrFor} title={`Table ${qrFor?.label ?? ''}`} onClose={() => setQrFor(null)}>
        {qrFor && (
          <div className="flex flex-col items-center text-center">
            <QrImage value={tableUrl(qrFor.qrToken)} size={220} />
            <p className="mt-3 break-all text-xs text-slate-500">{tableUrl(qrFor.qrToken)}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a href={tableUrl(qrFor.qrToken)} target="_blank" rel="noreferrer" className="rounded-lg px-4 py-2 text-sm font-medium ring-1 ring-slate-300">
                Open guest menu
              </a>
              <Button
                variant="danger"
                onClick={() =>
                  window.confirm('Make a new QR code for this table? The old printed code will stop working.') &&
                  run(async () => {
                    const updated = await api<TableDto>(`/tables/${qrFor.id}/rotate-qr`, { method: 'POST' });
                    setQrFor(updated);
                    setNotice(`New QR code made for table ${updated.label}. Reprint it.`);
                  })
                }
              >
                Replace QR code
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={showBulk} title="Add many tables" onClose={() => setShowBulk(false)}>
        <form onSubmit={addBulk} className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Field label="Prefix">
              <Input maxLength={10} value={bulk.prefix} onChange={(e) => setBulk({ ...bulk, prefix: e.target.value })} />
            </Field>
            <Field label="From">
              <Input type="number" min={1} max={999} value={bulk.from} onChange={(e) => setBulk({ ...bulk, from: Number(e.target.value) })} />
            </Field>
            <Field label="To">
              <Input type="number" min={1} max={999} value={bulk.to} onChange={(e) => setBulk({ ...bulk, to: Number(e.target.value) })} />
            </Field>
          </div>
          <Field label="Seats per table">
            <Input type="number" min={1} max={50} value={bulk.seats} onChange={(e) => setBulk({ ...bulk, seats: Number(e.target.value) })} />
          </Field>
          <p className="text-sm text-slate-600">
            Creates {bulk.prefix}
            {bulk.from} … {bulk.prefix}
            {bulk.to}. Existing names are skipped.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShowBulk(false)}>
              Cancel
            </Button>
            <Button type="submit">Create</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
