import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, refreshSession, setAccessToken, setSessionLostHandler } from '../api/client';
import { auth as authApi } from '../api/endpoints';
import type { Me, Permission } from '../api/types';
import { can as canDo, isGovernmentRole } from './permissions';

type Status = 'loading' | 'anonymous' | 'authenticated';

interface AuthValue {
  status: Status;
  user: Me | null;
  /** Why the last sign-in or restore ended, to show on the login screen. */
  notice: string | null;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  completePasswordChange(): Promise<void>;
  can(permission: Permission): boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<Me | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const clear = useCallback(
    (message: string | null) => {
      setAccessToken(null);
      setUser(null);
      setStatus('anonymous');
      setNotice(message);
      queryClient.clear(); // never leave one person's data in memory for the next
    },
    [queryClient],
  );

  // Restore a session after a reload: the HttpOnly cookie → a fresh access token → profile.
  useEffect(() => {
    let cancelled = false;
    setSessionLostHandler(() => clear('Your session has ended. Please sign in again.'));
    void (async () => {
      if (await refreshSession()) {
        try {
          const me = await authApi.me();
          if (!cancelled && isGovernmentRole(me.role)) {
            setUser(me);
            setStatus('authenticated');
            return;
          }
        } catch {
          /* fall through to anonymous */
        }
      }
      if (!cancelled) setStatus('anonymous');
    })();
    return () => {
      cancelled = true;
      setSessionLostHandler(null);
    };
  }, [clear]);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await authApi.login(email, password);
      if (!isGovernmentRole(result.user.role)) {
        await authApi.logout().catch(() => undefined);
        clear(null);
        throw new ApiError(403, 'NOT_GOVERNMENT_STAFF', 'This dashboard is for government staff. Police staff should use the police dashboard.');
      }
      setNotice(null);
      setUser(result.user);
      setStatus('authenticated');
    },
    [clear],
  );

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => undefined);
    clear(null);
  }, [clear]);

  const completePasswordChange = useCallback(async () => {
    setUser(await authApi.me());
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ status, user, notice, login, logout, completePasswordChange, can: (permission) => canDo(user, permission) }),
    [status, user, notice, login, logout, completePasswordChange],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
