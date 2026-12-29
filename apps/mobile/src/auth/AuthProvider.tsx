import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, apiClient, isNetworkError, onSessionExpired, type Profile, type RegisterInput } from '@/api';
import { pushService } from '@/features/push/pushService';
import { useI18n } from '@/i18n';
import { prefs, secure } from '@/utils/storage';

/**
 * Who is signed in. Tokens live in the API client (SecureStore); this context holds the
 * profile and the signed-in/out state the navigator switches on.
 *
 * Offline tolerance: with a stored session and a cached profile the app opens signed-in even
 * without a network, so someone can still read their reports' last known state.
 */

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  user: Profile | null;
  /** Shown once on the sign-in screen after the session ended on its own. */
  notice: 'sessionExpired' | null;
}

export interface AuthValue extends AuthState {
  signIn: (identifier: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  /** Signs out. Resolves `serverConfirmed: false` if the server could not be told (offline). */
  signOut: (options?: { everywhere?: boolean }) => Promise<{ serverConfirmed: boolean }>;
  setUser: (user: Profile) => void;
  refreshUser: () => Promise<void>;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { setLanguage } = useI18n();
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null, notice: null });
  const signingOut = useRef(false);

  const applyUser = useCallback(
    (user: Profile) => {
      void secure.setJson('profile', user);
      setLanguage(user.language);
      setState({ status: 'signedIn', user, notice: null });
    },
    [setLanguage],
  );

  const resetLocal = useCallback(async () => {
    queryClient.clear();
    await Promise.all([apiClient.clearSession(), secure.remove('profile').catch(() => undefined)]);
  }, [queryClient]);

  // Boot: restore a stored session, then refresh the profile in the background.
  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await apiClient.getSession().catch(() => null);
      if (!session) {
        if (active) setState({ status: 'signedOut', user: null, notice: null });
        return;
      }
      const cached = await secure.getJson<Profile>('profile');
      if (!active) return;
      setState({ status: 'signedIn', user: cached, notice: null });
      if (cached) setLanguage(cached.language);
      try {
        const fresh = await api.profile.me();
        if (active) applyUser(fresh);
      } catch {
        // Offline: keep the cached profile. A dead session is handled by onSessionExpired.
      }
    })();
    return () => {
      active = false;
    };
  }, [applyUser, setLanguage]);

  useEffect(
    () =>
      onSessionExpired(() => {
        queryClient.clear();
        void secure.remove('profile').catch(() => undefined);
        if (!signingOut.current) setState({ status: 'signedOut', user: null, notice: 'sessionExpired' });
      }),
    [queryClient],
  );

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      const result = await api.auth.login(identifier, password);
      queryClient.clear();
      await apiClient.setTokens(result.tokens);
      applyUser(result.user);
    },
    [applyUser, queryClient],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const result = await api.auth.register(input);
      queryClient.clear();
      await apiClient.setTokens(result.tokens);
      applyUser(result.user);
    },
    [applyUser, queryClient],
  );

  const signOut = useCallback(
    async (options: { everywhere?: boolean } = {}) => {
      signingOut.current = true;
      try {
        let serverConfirmed = true;
        if (options.everywhere) {
          // Signing out *other* devices is the whole point: if the server cannot be reached,
          // fail loudly instead of pretending it worked.
          await api.auth.logoutAll();
        } else {
          const installationId = await prefs.installationId();
          try {
            await api.auth.logout(installationId);
          } catch (error) {
            serverConfirmed = !isNetworkError(error);
          }
        }
        await pushService.deleteToken();
        await resetLocal();
        setState({ status: 'signedOut', user: null, notice: null });
        return { serverConfirmed };
      } finally {
        signingOut.current = false;
      }
    },
    [resetLocal],
  );

  const refreshUser = useCallback(async () => {
    applyUser(await api.profile.me());
  }, [applyUser]);

  const clearNotice = useCallback(() => setState((current) => ({ ...current, notice: null })), []);

  const value = useMemo<AuthValue>(
    () => ({ ...state, signIn, register, signOut, setUser: applyUser, refreshUser, clearNotice }),
    [state, signIn, register, signOut, applyUser, refreshUser, clearNotice],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
