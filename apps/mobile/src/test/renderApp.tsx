import AsyncStorage from '@react-native-async-storage/async-storage';
import { render } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import App from '@/app/App';
import { apiClient, type Profile } from '@/api';
import { env } from '@/config/env';
import { prefs } from '@/utils/storage';
import { createFakeFetch, ok } from './fakeFetch';
import { pageMeta, profile, tokens } from './fixtures';

/**
 * Renders the real app (providers, navigation, screens, API client and endpoints) with only
 * the network and native modules faked. Background requests the app makes on its own get
 * harmless default answers; a test replaces them with `fake.set(...)`.
 */
type Fake = ReturnType<typeof createFakeFetch>;

export async function renderApp(options: { onboarded?: boolean; signedIn?: boolean; user?: Profile; routes?: (fake: Fake) => void } = {}) {
  const { onboarded = true, signedIn = false, user = profile(), routes } = options;
  const fake = createFakeFetch(env.apiUrl);
  global.fetch = fake.fetch;

  await AsyncStorage.clear();
  (SecureStore as unknown as { __reset: () => void }).__reset();
  await apiClient.clearSession();
  if (onboarded) await prefs.setOnboarded();
  if (signedIn) await apiClient.setTokens(tokens(1));

  fake.set('GET', '/me', ok(user));
  fake.set('GET', '/notifications/unread-count', ok({ unread: 0 }));
  fake.set('GET', '/notifications', ok([], pageMeta(0)));
  fake.set('GET', '/zones/active', ok([], pageMeta(0)));
  fake.set('GET', '/reports/disaster/mine', ok([], pageMeta(0)));
  fake.set('GET', '/reports/police/mine', ok([], pageMeta(0)));

  routes?.(fake);

  const screen = await render(<App />);
  return { ...screen, fake, user };
}
