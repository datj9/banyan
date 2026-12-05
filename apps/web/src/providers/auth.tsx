import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  fetchMe,
  fetchMyRoutes,
  login as apiLogin,
  logout as apiLogout,
  AUTH_SESSION_INVALID_EVENT,
  type AuthSessionInvalidDetail,
  type User,
} from '@/lib/api';

export interface AuthCtx {
  user: User | null;
  allowedRoutes: ReadonlySet<string>;
  hasRoute: (key: string) => boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<User>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [allowedRoutes, setAllowedRoutes] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const handlingInvalidSessionRef = useRef(false);

  const refresh = useCallback(async () => {
    const u = await fetchMe();
    setUser(u);
    if (u) {
      const keys = await fetchMyRoutes();
      setAllowedRoutes(new Set(keys));
    } else {
      setAllowedRoutes(new Set());
    }
  }, []);

  useEffect(() => {
    (async () => {
      await refresh();
      setLoading(false);
    })();
  }, [refresh]);

  const signIn = useCallback(async (email: string, password: string) => {
    const u = await apiLogin(email, password);
    const keys = await fetchMyRoutes();
    handlingInvalidSessionRef.current = false;
    setUser(u);
    setAllowedRoutes(new Set(keys));
    return u;
  }, []);

  const signOut = useCallback(async () => {
    await apiLogout();
    handlingInvalidSessionRef.current = false;
    setUser(null);
    setAllowedRoutes(new Set());
  }, []);

  useEffect(() => {
    const onInvalidSession = (event: Event) => {
      if (handlingInvalidSessionRef.current) return;
      handlingInvalidSessionRef.current = true;

      const detail = (event as CustomEvent<AuthSessionInvalidDetail>).detail;
      const disabled = /disabled|deactivated|inactive/i.test(detail?.message ?? '');
      window.alert(
        disabled
          ? 'Your account has been deactivated. You will be signed out.'
          : 'Your account has been deactivated or your session is no longer valid. You will be signed out.',
      );

      void apiLogout().finally(() => {
        setUser(null);
        setAllowedRoutes(new Set());
        setLoading(false);
      });
    };

    window.addEventListener(AUTH_SESSION_INVALID_EVENT, onInvalidSession);
    return () => window.removeEventListener(AUTH_SESSION_INVALID_EVENT, onInvalidSession);
  }, []);

  const hasRoute = useCallback((key: string) => allowedRoutes.has(key), [allowedRoutes]);

  return (
    <Ctx.Provider value={{ user, allowedRoutes, hasRoute, loading, signIn, signOut, refresh }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
