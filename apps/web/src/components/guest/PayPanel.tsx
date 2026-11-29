'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatPKR, type CustomerSessionDto, type IssuedOfferDto } from '@rs/shared';
import { ApiError, errorMessage, publicApi } from '@/lib/api';
import { newKey } from '@/lib/cart';
import { Alert, Button, cx } from '@/components/ui';

export function offerLabel(o: Pick<IssuedOfferDto, 'discountType' | 'discountValue'>): string {
  return o.discountType === 'PERCENT' ? `${o.discountValue}% off` : `${formatPKR(o.discountValue)} off`;
}

/** Everything about paying: choose method → waiting for staff → paid (offer + review). */
export function PayPanel({
  session,
  token,
  brand,
  onSession,
  onNewVisit,
}: {
  session: CustomerSessionDto;
  token: string;
  brand: string;
  onSession: (s: CustomerSessionDto) => void;
  onNewVisit: () => void;
}) {
  const [method, setMethod] = useState<'CASH' | 'DIGITAL' | null>(null);
  const [reference, setReference] = useState('');
  const [coupon, setCoupon] = useState('');
  const [showCoupon, setShowCoupon] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per payment attempt: a retry after a dropped connection reuses it; a new attempt gets a new one.
  const [key, setKey] = useState(newKey);

  const bill = session.bill;
  const info = session.paymentInfo;
  const payment = session.payment;
  const paid = bill?.status === 'PAID';
  const pending = payment?.status === 'PENDING';
  const hasOrders = session.orders.some((o) => o.status !== 'CANCELLED');

  if (paid) return <PaidView session={session} token={token} brand={brand} onSession={onSession} onNewVisit={onNewVisit} />;
  if (!bill || !hasOrders) return null;

  const submit = async () => {
    if (!method || busy) return;
    setBusy(true);
    setError(null);
    try {
      const s = await publicApi<CustomerSessionDto>('/public/session/pay', {
        method: 'POST',
        token,
        body: {
          method,
          idempotencyKey: key,
          reference: method === 'DIGITAL' ? reference.trim() : undefined,
          couponCode: coupon.trim() || undefined,
        },
      });
      onSession(s);
      setKey(newKey());
    } catch (err) {
      // Network errors keep the key (safe retry); a refused request gets a fresh key.
      if (!(err instanceof ApiError && err.status === 0)) setKey(newKey());
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      onSession(await publicApi<CustomerSessionDto>('/public/session/pay/cancel', { method: 'POST', token }));
      setMethod(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (pending && payment) {
    return (
      <div className="rounded-2xl bg-white p-5 text-center shadow-sm ring-1 ring-slate-200">
        <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-4 border-slate-200" style={{ borderTopColor: brand }} />
        <p className="text-lg font-semibold">
          {payment.method === 'CASH' ? 'A waiter is coming to collect cash' : 'Checking your payment…'}
        </p>
        <p className="mt-1 text-3xl font-bold">{formatPKR(payment.amount)}</p>
        {bill.discount > 0 && <p className="text-sm text-emerald-700">Includes {formatPKR(bill.discount)} offer discount</p>}
        {payment.reference && <p className="mt-2 text-xs text-slate-500">Transaction ID: {payment.reference}</p>}
        <p className="mt-3 text-sm text-slate-500">This page updates by itself once staff confirm.</p>
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        <Button variant="ghost" className="mt-3" loading={busy} onClick={cancel}>
          Change payment method
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Pay the bill</h3>
        <span className="text-xl font-bold">{formatPKR(bill.total)}</span>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}

      <div className="mt-4 grid grid-cols-2 gap-3">
        {(['CASH', 'DIGITAL'] as const).map((m) => {
          const disabled = m === 'DIGITAL' && !info.digitalPaymentsEnabled;
          return (
            <button
              key={m}
              disabled={disabled}
              onClick={() => setMethod(m)}
              className={cx(
                'rounded-xl p-4 text-left ring-1 transition disabled:cursor-not-allowed disabled:opacity-40',
                method === m ? 'ring-2' : 'ring-slate-200',
              )}
              style={method === m ? { boxShadow: `inset 0 0 0 2px ${brand}` } : undefined}
            >
              <p className="text-2xl">{m === 'CASH' ? '💵' : '📱'}</p>
              <p className="mt-1 font-semibold">{m === 'CASH' ? 'Cash' : 'Scan & pay'}</p>
              <p className="text-xs text-slate-500">{m === 'CASH' ? 'Waiter collects at table' : disabled ? 'Not available' : 'Raast / JazzCash / Easypaisa'}</p>
            </button>
          );
        })}
      </div>

      {method === 'DIGITAL' && (
        <div className="mt-4 space-y-3 rounded-xl bg-slate-50 p-4">
          {info.paymentQrUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={info.paymentQrUrl} alt="Payment QR code" className="mx-auto h-48 w-48 rounded-lg bg-white object-contain p-2" />
          )}
          {(info.paymentAccountTitle || info.paymentAccountNumber) && (
            <div className="text-center text-sm">
              {info.paymentAccountTitle && <p className="font-semibold">{info.paymentAccountTitle}</p>}
              {info.paymentAccountNumber && (
                <button
                  className="font-mono text-lg tracking-wide underline decoration-dotted"
                  onClick={() => navigator.clipboard?.writeText(info.paymentAccountNumber!)}
                  title="Tap to copy"
                >
                  {info.paymentAccountNumber}
                </button>
              )}
            </div>
          )}
          {info.paymentInstructions && <p className="text-center text-xs text-slate-600">{info.paymentInstructions}</p>}
          <p className="text-center text-sm">
            Send <span className="font-bold">{formatPKR(bill.total)}</span>, then enter the transaction ID below.
          </p>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            maxLength={100}
            placeholder="Transaction ID (e.g. 012345678901)"
            className="block w-full rounded-lg px-3 py-3 text-center font-mono ring-1 ring-slate-300 focus:outline-none focus:ring-2"
          />
        </div>
      )}

      <div className="mt-3">
        {showCoupon ? (
          <input
            value={coupon}
            onChange={(e) => setCoupon(e.target.value.toUpperCase())}
            maxLength={12}
            placeholder="Offer code"
            className="block w-full rounded-lg px-3 py-2 text-center font-mono uppercase ring-1 ring-slate-300 focus:outline-none focus:ring-2"
          />
        ) : (
          <button className="text-sm font-medium underline" style={{ color: brand }} onClick={() => setShowCoupon(true)}>
            Have an offer code?
          </button>
        )}
      </div>

      <Button
        className="mt-4 w-full !py-3 text-base"
        style={{ background: brand }}
        disabled={!method || (method === 'DIGITAL' && reference.trim().length < 4)}
        loading={busy}
        onClick={submit}
      >
        {method === 'CASH' ? 'Call waiter to pay cash' : method === 'DIGITAL' ? 'I’ve paid — confirm' : 'Choose how to pay'}
      </Button>
    </div>
  );
}

function PaidView({
  session,
  token,
  brand,
  onSession,
  onNewVisit,
}: {
  session: CustomerSessionDto;
  token: string;
  brand: string;
  onSession: (s: CustomerSessionDto) => void;
  onNewVisit: () => void;
}) {
  const bill = session.bill!;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-5 text-center shadow-sm ring-1 ring-slate-200">
        <p className="text-4xl">✅</p>
        <p className="mt-2 text-lg font-semibold">Paid — thank you!</p>
        <p className="text-2xl font-bold">{formatPKR(bill.total)}</p>
        {bill.discount > 0 && <p className="text-sm text-emerald-700">You saved {formatPKR(bill.discount)}</p>}
      </div>

      {session.offer && (
        <div className="overflow-hidden rounded-2xl text-white shadow-lg" style={{ background: `linear-gradient(135deg, ${brand}, #111827)` }}>
          <div className="p-5">
            <p className="text-xs font-semibold uppercase tracking-widest opacity-80">Your reward for next time</p>
            <p className="mt-1 text-2xl font-bold">{offerLabel(session.offer)}</p>
            <p className="text-sm opacity-90">{session.offer.title}</p>
            <p className="mt-3 rounded-lg bg-white/15 py-2 text-center font-mono text-2xl tracking-[0.3em]">{session.offer.code}</p>
            <p className="mt-2 text-xs opacity-80">Valid until {new Date(session.offer.expiresAt).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
          </div>
          <Link href={`/o/${session.offer.code}`} className="block bg-white/10 py-3 text-center text-sm font-semibold hover:bg-white/20">
            Save this offer →
          </Link>
        </div>
      )}

      {!session.reviewed ? <ReviewForm token={token} brand={brand} onDone={() => onSession({ ...session, reviewed: true })} /> : (
        <p className="text-center text-sm text-slate-500">Thanks for your feedback! 🙏</p>
      )}

      <Button variant="secondary" className="w-full" onClick={onNewVisit}>
        Start a new order
      </Button>
    </div>
  );
}

function Stars({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{label}</p>
      <div className="flex gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(n)}
            className={cx('text-3xl transition', n <= value ? 'opacity-100' : 'opacity-25 grayscale')}
          >
            ⭐
          </button>
        ))}
      </div>
    </div>
  );
}

function ReviewForm({ token, brand, onDone }: { token: string; brand: string; onDone: () => void }) {
  const [food, setFood] = useState(0);
  const [service, setService] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await publicApi('/public/session/review', {
        method: 'POST',
        token,
        body: { foodRating: food, serviceRating: service, comment: comment.trim() || undefined },
      });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h3 className="font-semibold">How was everything?</h3>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
      <div className="mt-3 space-y-3">
        <Stars label="Food" value={food} onChange={setFood} />
        <Stars label="Service" value={service} onChange={setService} />
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={500}
          rows={2}
          placeholder="Anything we should know? (optional)"
          className="block w-full rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 focus:outline-none focus:ring-2"
        />
      </div>
      <Button className="mt-3 w-full" style={{ background: brand }} disabled={!food || !service} loading={busy} onClick={submit}>
        Send feedback
      </Button>
    </div>
  );
}
