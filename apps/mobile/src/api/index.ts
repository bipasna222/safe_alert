import { env } from '@/config/env';
import { secure } from '@/utils/storage';
import { ApiClient, type SessionStore, type StoredSession } from './client';
import { createEndpoints } from './endpoints';

const expiredListeners = new Set<() => void>();

/** Subscribe to "the session is gone" (revoked elsewhere, refresh rejected). */
export function onSessionExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => expiredListeners.delete(listener);
}

const store: SessionStore = {
  load: () => secure.getJson<StoredSession>('session'),
  save: (session) => secure.setJson('session', session),
  clear: () => secure.remove('session'),
};

export const apiClient = new ApiClient({
  baseUrl: env.apiUrl,
  store,
  onSessionExpired: () => expiredListeners.forEach((listener) => listener()),
});

export const api = createEndpoints(apiClient);

export * from './errors';
export type * from './schemas';
export type * from './endpoints';
