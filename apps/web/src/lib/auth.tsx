'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthResponse, PublicUser, Role } from '@rs/shared';
import { ROLE_HOME } from '@rs/shared';
import { api, tokens } from './api';

interface AuthState {
  user: PublicUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!tokens.refresh && !tokens.access) {
        setLoading(false);
        return;
      }
      try {
        const me = await api<PublicUser>('/auth/me');
        if (!cancelled) setUser(me);
      } catch {
        tokens.clear();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<AuthResponse>('/auth/login', { method: 'POST', body: { email, password }, auth: false });
    tokens.set(res);
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    const refreshToken = tokens.refresh;
    tokens.clear();
    setUser(null);
    if (refreshToken) {
      await api('/auth/logout', { method: 'POST', body: { refreshToken }, auth: false }).catch(() => undefined);
    }
  }, []);

  const value = useMemo(() => ({ user, loading, login, logout }), [user, loading, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Redirects away unless the signed-in user has one of the allowed roles. */
export function useRequireRole(allowed: readonly Role[]) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const allowedKey = allowed.join(',');
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/login');
    else if (!allowed.includes(user.role)) router.replace(ROLE_HOME[user.role]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loading, router, allowedKey]);
  return { user: user && allowed.includes(user.role) ? user : null, loading };
}
