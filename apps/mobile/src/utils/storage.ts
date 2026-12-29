import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { Language } from '@/i18n';
import { newId } from './id';

/**
 * Two stores on purpose:
 *  - SecureStore (Keychain / Android Keystore) for anything that identifies or authenticates
 *    the person: tokens and the cached profile (it contains their phone number);
 *  - AsyncStorage for harmless preferences.
 */

const KEYS = {
  session: 'safealert.session.v1',
  profile: 'safealert.profile.v1',
  onboarded: 'safealert.onboarded.v1',
  language: 'safealert.language',
  installationId: 'safealert.installationId',
  locationAsked: 'safealert.locationAsked',
  pushAsked: 'safealert.pushAsked',
  seenAlerts: 'safealert.seenAlerts.v1',
} as const;

const SEEN_ALERTS_MAX = 100;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

async function readJson<T>(read: () => Promise<string | null>): Promise<T | null> {
  try {
    const raw = await read();
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export const secure = {
  getJson: <T>(key: 'session' | 'profile') => readJson<T>(() => SecureStore.getItemAsync(KEYS[key], SECURE_OPTIONS)),
  setJson: (key: 'session' | 'profile', value: unknown) =>
    SecureStore.setItemAsync(KEYS[key], JSON.stringify(value), SECURE_OPTIONS),
  remove: (key: 'session' | 'profile') => SecureStore.deleteItemAsync(KEYS[key], SECURE_OPTIONS),
};

export const prefs = {
  async hasOnboarded(): Promise<boolean> {
    return (await AsyncStorage.getItem(KEYS.onboarded)) === '1';
  },
  setOnboarded: () => AsyncStorage.setItem(KEYS.onboarded, '1'),
  async getLanguage(): Promise<Language | null> {
    const value = await AsyncStorage.getItem(KEYS.language);
    return value === 'en' || value === 'ne' ? value : null;
  },
  setLanguage: (language: Language) => AsyncStorage.setItem(KEYS.language, language),
  async hasAskedLocation(): Promise<boolean> {
    return (await AsyncStorage.getItem(KEYS.locationAsked)) === '1';
  },
  setAskedLocation: () => AsyncStorage.setItem(KEYS.locationAsked, '1'),
  async hasAskedPush(): Promise<boolean> {
    return (await AsyncStorage.getItem(KEYS.pushAsked)) === '1';
  },
  setAskedPush: () => AsyncStorage.setItem(KEYS.pushAsked, '1'),
  /** Alert versions (`id@updatedAt`) already shown full-screen, so a resume check never repeats one. */
  async seenAlerts(): Promise<string[]> {
    try {
      const parsed = JSON.parse((await AsyncStorage.getItem(KEYS.seenAlerts)) ?? '[]') as unknown;
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  },
  async markAlertSeen(key: string): Promise<void> {
    const seen = (await prefs.seenAlerts()).filter((k) => k !== key);
    await AsyncStorage.setItem(KEYS.seenAlerts, JSON.stringify([...seen, key].slice(-SEEN_ALERTS_MAX)));
  },
  /** Random per-install id; lets the backend stop pushes to exactly this device on logout. */
  async installationId(): Promise<string> {
    const existing = await AsyncStorage.getItem(KEYS.installationId);
    if (existing) return existing;
    const id = newId();
    await AsyncStorage.setItem(KEYS.installationId, id);
    return id;
  },
};
