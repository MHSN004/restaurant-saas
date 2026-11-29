import Link from 'next/link';
import { APP_NAME } from '@/lib/config';

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-white px-6 text-center">
      <p className="mb-3 rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700">For restaurants in Pakistan</p>
      <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">{APP_NAME}</h1>
      <p className="mt-4 max-w-xl text-lg text-slate-600">
        Table QR ordering, live kitchen and waiter screens, cash and digital billing, loyalty offers and owner finances —
        in one place.
      </p>
      <Link
        href="/login"
        className="mt-8 rounded-lg bg-brand-700 px-6 py-3 text-sm font-semibold text-white shadow hover:bg-brand-900"
      >
        Staff sign in
      </Link>
    </main>
  );
}
