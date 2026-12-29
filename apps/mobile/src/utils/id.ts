import { randomUUID } from 'expo-crypto';

/** RFC 4122 v4 id. Used for installation ids and `Idempotency-Key` headers (backend: 8–100 chars). */
export function newId(): string {
  try {
    return randomUUID();
  } catch {
    // Extremely old runtime without a native CSPRNG: fall back, ids only need to be unique.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
}
