'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import type { PublicOfferDto } from '@rs/shared';
import { errorMessage, publicApi } from '@/lib/api';
import { offerLabel } from '@/components/guest/PayPanel';
import { Button, Spinner } from '@/components/ui';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

type PushState = 'unsupported' | 'idle' | 'working' | 'on' | 'denied' | 'error';

/**
 * The guest's saved loyalty offer. Works as a plain link everywhere (WhatsApp, bookmarks,
 * home screen); Web Push is an optional extra where the browser supports it.
 */
export default function OfferPage() {
  const { code } = useParams<{ code: string }>();
  const [offer, setOffer] = useState<PublicOfferDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [push, setPush] = useState<PushState>('idle');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    publicApi<PublicOfferDto>(`/public/offers/${encodeURIComponent(code)}`).then(setOffer).catch((e) => setError(errorMessage(e)));
    const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) setPush('unsupported');
    else if (Notification.permission === 'denied') setPush('denied');
  }, [code]);

  const enablePush = async () => {
    if (!offer?.vapidPublicKey) return;
    setPush('working');
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setPush('denied');
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(offer.vapidPublicKey) as BufferSource }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      await publicApi(`/public/offers/${encodeURIComponent(offer.code)}/push`, { method: 'POST', body: { endpoint: json.endpoint, keys: json.keys } });
      setPush('on');
    } catch {
      setPush('error');
    }
  };

  const share = async () => {
    const url = window.location.href;
    const text = offer ? `${offerLabel(offer)} at ${offer.restaurant.name} — code ${offer.code}` : url;
    try {
      if (navigator.share) await navigator.share({ title: offer?.restaurant.name, text, url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {
      /* user cancelled */
    }
  };

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <p className="text-4xl">🎟️</p>
          <p className="mt-2 font-semibold">{error}</p>
        </div>
      </main>
    );
  }
  if (!offer) return <Spinner label="Loading your offer…" />;

  const brand = offer.restaurant.primaryColor;
  const usable = offer.status === 'VALID';

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-sm">
        <div className="mb-4 flex items-center justify-center gap-2">
          {offer.restaurant.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={offer.restaurant.logoUrl} alt="" className="h-10 w-10 rounded-xl object-cover" />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-xl font-bold text-white" style={{ background: brand }}>
              {offer.restaurant.name.charAt(0)}
            </div>
          )}
          <p className="text-lg font-semibold">{offer.restaurant.name}</p>
        </div>

        <div
          className="relative overflow-hidden rounded-3xl p-6 text-white shadow-xl"
          style={{ background: `linear-gradient(135deg, ${brand}, #111827)`, opacity: usable ? 1 : 0.6 }}
        >
          <p className="text-xs font-semibold uppercase tracking-widest opacity-80">Your next visit</p>
          <p className="mt-2 text-4xl font-extrabold">{offerLabel(offer)}</p>
          <p className="mt-1 opacity-90">{offer.title}</p>
          {offer.description && <p className="mt-1 text-sm opacity-75">{offer.description}</p>}
          <div className="mt-5 rounded-xl bg-white py-3 text-center font-mono text-3xl font-bold tracking-[0.3em]" style={{ color: brand }}>
            {offer.code}
          </div>
          <p className="mt-3 text-center text-sm opacity-90">
            {offer.status === 'VALID' && `Valid until ${new Date(offer.expiresAt).toLocaleDateString('en-PK', { day: 'numeric', month: 'long', year: 'numeric' })}`}
            {offer.status === 'REDEEMED' && 'Already used — thanks for coming back!'}
            {offer.status === 'EXPIRED' && 'This offer has expired.'}
          </p>
        </div>

        {usable && (
          <p className="mt-4 text-center text-sm text-slate-600">
            Enter this code when you pay at {offer.restaurant.name}, or show it to your waiter.
          </p>
        )}

        <div className="mt-6 space-y-3">
          <Button className="w-full !py-3" style={{ background: brand }} onClick={share}>
            {copied ? 'Link copied ✓' : 'Save / share this offer'}
          </Button>
          {offer.pushAvailable && push !== 'unsupported' && (
            <Button variant="secondary" className="w-full !py-3" loading={push === 'working'} disabled={push === 'on' || push === 'denied'} onClick={enablePush}>
              {push === 'on'
                ? '🔔 You’ll get future offers'
                : push === 'denied'
                  ? 'Notifications are blocked in your browser'
                  : push === 'error'
                    ? 'Try again: notify me of future offers'
                    : '🔔 Notify me of future offers'}
            </Button>
          )}
          <p className="text-center text-xs text-slate-500">
            Tip: add this page to your home screen so it’s always one tap away.
          </p>
          <Link href={`/r/${offer.restaurant.slug}`} className="block text-center text-sm font-medium underline" style={{ color: brand }}>
            See {offer.restaurant.name}’s favourites
          </Link>
        </div>
      </div>
    </main>
  );
}
