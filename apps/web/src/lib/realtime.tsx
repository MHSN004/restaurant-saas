'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { RealtimeEvent } from '@rs/shared';
import { API_URL } from './config';

export type LiveStatus = 'connecting' | 'live' | 'offline';

/**
 * Subscribes to server push events and calls `onChange` (debounced) when any arrive.
 * Also polls every `pollMs` as a safety net, faster while the socket is down, so screens
 * stay correct on flaky restaurant Wi-Fi.
 */
export function useLiveUpdates(
  /** A token, or a getter that is re-read on every (re)connect so refreshed tokens are used. */
  token: string | null | (() => string | null),
  events: RealtimeEvent[],
  onChange: (event: RealtimeEvent, payload: Record<string, unknown>) => void,
  pollMs = 30_000,
): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const handler = useRef(onChange);
  handler.current = onChange;
  const eventsKey = events.join(',');
  const getToken = useRef(token);
  getToken.current = token;
  const enabled = typeof token === 'function' ? true : !!token;
  const tokenKey = typeof token === 'function' ? 'getter' : token;

  useEffect(() => {
    if (!enabled) return;
    const current = () => {
      const t = getToken.current;
      return (typeof t === 'function' ? t() : t) ?? '';
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    let socket: Socket | null = io(API_URL, {
      auth: (cb) => cb({ token: current() }),
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = (event: RealtimeEvent, payload: Record<string, unknown>) => {
      clearTimeout(timer);
      timer = setTimeout(() => handler.current(event, payload), 150);
    };

    socket.on('ready', () => setStatus('live'));
    socket.on('disconnect', (reason) => {
      setStatus('offline');
      // Server-side disconnects (e.g. expired token) are not retried automatically by socket.io.
      if (reason === 'io server disconnect') {
        clearTimeout(retry);
        retry = setTimeout(() => socket?.connect(), 5_000);
      }
    });
    socket.on('connect_error', () => setStatus('offline'));
    socket.on('auth_error', () => setStatus('offline'));
    for (const e of eventsKey.split(',') as RealtimeEvent[]) {
      socket.on(e, (payload: Record<string, unknown>) => fire(e, payload ?? {}));
    }

    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
      socket?.removeAllListeners();
      socket?.close();
      socket = null;
    };
  }, [enabled, tokenKey, eventsKey]);

  // Safety-net polling: every pollMs when live, every 8s when offline.
  useEffect(() => {
    if (!enabled) return;
    const interval = setInterval(
      () => handler.current('session.updated', { poll: true }),
      status === 'live' ? pollMs : 8_000,
    );
    const onVisible = () => {
      if (document.visibilityState === 'visible') handler.current('session.updated', { poll: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, status, pollMs]);

  return status;
}

/** Short beep using WebAudio (no asset needed). Browsers allow it after the first user tap. */
export function beep(times = 2): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    for (let i = 0; i < times; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.3;
      gain.gain.setValueAtTime(0.25, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.start(t);
      osc.stop(t + 0.25);
    }
    setTimeout(() => ctx.close(), times * 300 + 200);
  } catch {
    /* audio not available */
  }
}

export function LiveDot({ status }: { status: LiveStatus }) {
  const map = {
    live: ['bg-emerald-500', 'Live'],
    connecting: ['bg-amber-400', 'Connecting…'],
    offline: ['bg-rose-500', 'Reconnecting…'],
  } as const;
  const [color, label] = map[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
      <span className={`h-2 w-2 rounded-full ${color} ${status === 'live' ? 'animate-pulse' : ''}`} />
      {label}
    </span>
  );
}
