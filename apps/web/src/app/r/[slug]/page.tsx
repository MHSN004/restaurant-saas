'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { formatPKR, type MenuItemDto, type PublicBranding } from '@rs/shared';
import { errorMessage, publicApi } from '@/lib/api';
import { Spinner } from '@/components/ui';

type RestaurantPage = PublicBranding & { featured: MenuItemDto[] };

/** Public restaurant page with its featured favourites (target of offer notifications). */
export default function RestaurantPublicPage() {
  const { slug } = useParams<{ slug: string }>();
  const [data, setData] = useState<RestaurantPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    publicApi<RestaurantPage>(`/public/restaurants/${encodeURIComponent(slug)}`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [slug]);

  if (error) return <p className="p-10 text-center text-slate-600">{error}</p>;
  if (!data) return <Spinner />;
  const brand = data.primaryColor;

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="px-6 pb-10 pt-12 text-center text-white" style={{ background: `linear-gradient(160deg, ${brand}, #111827)` }}>
        {data.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={data.logoUrl} alt="" className="mx-auto h-16 w-16 rounded-2xl object-cover ring-4 ring-white/30" />
        ) : (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white/20 text-2xl font-bold">{data.name.charAt(0)}</div>
        )}
        <h1 className="mt-3 text-3xl font-bold">{data.name}</h1>
        <p className="mt-1 opacity-80">Scan the QR code on your table to order.</p>
      </header>
      <section className="mx-auto -mt-6 max-w-3xl px-4 pb-12">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">⭐ Favourites</h2>
        {data.featured.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center text-slate-500 shadow-sm">Come in and see the full menu!</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {data.featured.map((i) => (
              <div key={i.id} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
                {i.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={i.imageUrl} alt="" className="h-28 w-full object-cover" />
                ) : (
                  <div className="h-28" style={{ background: `${brand}22` }} />
                )}
                <div className="p-3">
                  <p className="text-sm font-medium">{i.name}</p>
                  <p className="text-sm font-semibold" style={{ color: brand }}>
                    {formatPKR(i.price)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
