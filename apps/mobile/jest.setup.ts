/**
 * Test doubles for native modules. Each mock is controllable from a test with
 * `jest.mocked(Module.fn).mockResolvedValueOnce(...)`; the defaults describe a phone with
 * location allowed, a GPS fix in Kathmandu, and no Firebase configuration.
 */
import mockAsyncStorage from '@react-native-async-storage/async-storage/jest/async-storage-mock';
import type * as ReactModule from 'react';
import type * as ReactNativeModule from 'react-native';

jest.mock('@react-native-async-storage/async-storage', () => mockAsyncStorage);

jest.mock('@react-native-community/netinfo', () => {
  const state = { isConnected: true, isInternetReachable: true, type: 'wifi', details: null };
  const listeners = new Set<(mockState: typeof state) => void>();
  return {
    __esModule: true,
    default: {
      fetch: jest.fn(() => Promise.resolve(state)),
      addEventListener: jest.fn((listener: (mockState: typeof state) => void) => {
        listeners.add(listener);
        listener(state);
        return () => listeners.delete(listener);
      }),
      __setConnected(connected: boolean) {
        state.isConnected = connected;
        state.isInternetReachable = connected;
        listeners.forEach((listener) => listener({ ...state }));
      },
    },
    useNetInfo: jest.fn(() => state),
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    setItemAsync: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    }),
    deleteItemAsync: jest.fn((key: string) => {
      store.delete(key);
      return Promise.resolve();
    }),
    __reset: () => store.clear(),
  };
});

jest.mock('expo-crypto', () => {
  let counter = 0;
  return {
    randomUUID: jest.fn(() => {
      counter += 1;
      return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
    }),
  };
});

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '0.1.0', extra: { appEnv: 'test', firebaseConfigured: false } } },
}));

jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(() => Promise.resolve()), hideAsync: jest.fn(() => Promise.resolve()) }));

jest.mock('expo-location', () => {
  const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
  const fix = { coords: { latitude: 27.7172, longitude: 85.324, accuracy: 12, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: 1767000000000 };
  return {
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
    Accuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 },
    getForegroundPermissionsAsync: jest.fn(() => Promise.resolve(granted)),
    requestForegroundPermissionsAsync: jest.fn(() => Promise.resolve(granted)),
    hasServicesEnabledAsync: jest.fn(() => Promise.resolve(true)),
    getCurrentPositionAsync: jest.fn(() => Promise.resolve(fix)),
    getLastKnownPositionAsync: jest.fn(() => Promise.resolve(null)),
  };
});

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { All: 'All', Images: 'Images', Videos: 'Videos' },
  requestCameraPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted', canAskAgain: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted', canAskAgain: true })),
  launchCameraAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
  launchImageLibraryAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
}));

jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  createAudioPlayer: jest.fn(() => ({ loop: false, volume: 1, play: jest.fn(), pause: jest.fn(), remove: jest.fn() })),
  requestRecordingPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  setAudioModeAsync: jest.fn(() => Promise.resolve()),
  useAudioRecorder: jest.fn(() => ({ prepareToRecordAsync: jest.fn(), record: jest.fn(), stop: jest.fn(), uri: null })),
  useAudioRecorderState: jest.fn(() => ({ isRecording: false, durationMillis: 0 })),
}));

jest.mock('react-native-maps', () => {
  const { forwardRef, useImperativeHandle, createElement } = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<typeof ReactNativeModule>('react-native');
  const MapView = forwardRef((props: Record<string, unknown>, ref) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), animateCamera: jest.fn() }));
    return createElement(View, { ...props, testID: (props.testID as string | undefined) ?? 'map-view' });
  });
  const Marker = (props: Record<string, unknown>) => createElement(View, props);
  return { __esModule: true, default: MapView, Marker, PROVIDER_GOOGLE: 'google' };
});

jest.mock('@react-native-firebase/app', () => ({ getApp: jest.fn(() => ({})) }));
jest.mock('@react-native-firebase/messaging', () => ({
  AuthorizationStatus: { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2, EPHEMERAL: 3 },
  getMessaging: jest.fn(() => ({})),
  hasPermission: jest.fn(() => Promise.resolve(1)),
  requestPermission: jest.fn(() => Promise.resolve(1)),
  getToken: jest.fn(() => Promise.resolve('fcm-token')),
  deleteToken: jest.fn(() => Promise.resolve()),
  getInitialNotification: jest.fn(() => Promise.resolve(null)),
  onMessage: jest.fn(() => () => undefined),
  onNotificationOpenedApp: jest.fn(() => () => undefined),
  onTokenRefresh: jest.fn(() => () => undefined),
  setBackgroundMessageHandler: jest.fn(),
}));

// Icons render as plain text in tests; the font loader is not needed.
jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = jest.requireActual<typeof ReactModule>('react');
  const { Text } = jest.requireActual<typeof ReactNativeModule>('react-native');
  const Icon = ({ name }: { name: string }) => createElement(Text, null, `[${name}]`);
  Icon.glyphMap = new Proxy({}, { get: () => 0, has: () => true });
  return { __esModule: true, default: Icon };
});

jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: object }>('react-native-safe-area-context/jest/mock').default);
