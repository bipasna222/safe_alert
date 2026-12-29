import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo app configuration. Native projects are generated from this file (`expo prebuild`), so
 * nothing here is hand-edited in android/ or ios/.
 *
 * Firebase: the two Firebase config files belong to one Firebase project and are not
 * committed. When a file is missing the Firebase plugins are skipped, the app still builds,
 * and push notifications report themselves as "not configured" instead of crashing.
 */

const APP_ENV = process.env.APP_ENV ?? 'development';
const isProduction = APP_ENV === 'production';

const androidServicesFile = resolve(__dirname, process.env.GOOGLE_SERVICES_JSON ?? './google-services.json');
const iosServicesFile = resolve(__dirname, process.env.GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist');
const hasAndroidFirebase = existsSync(androidServicesFile);
const hasIosFirebase = existsSync(iosServicesFile);
const firebaseEnabled = hasAndroidFirebase && hasIosFirebase;

const plugins: NonNullable<ExpoConfig['plugins']> = [
  'expo-secure-store',
  // Same colour as the in-app splash (src/features/onboarding/SplashScreen.tsx) for a seamless hand-over.
  ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160, resizeMode: 'contain', backgroundColor: '#0B3B66' }],
  [
    'expo-location',
    {
      locationWhenInUsePermission:
        'SafeAlert uses your location to pre-fill where an incident happened and to tell you about danger zones near you.',
      // Foreground only: no "Always" prompt strings, no background location on either platform.
      locationAlwaysAndWhenInUsePermission: false,
      locationAlwaysPermission: false,
      isAndroidBackgroundLocationEnabled: false,
    },
  ],
  [
    'expo-image-picker',
    {
      photosPermission: 'SafeAlert needs access to your photos so you can attach evidence to a report.',
      cameraPermission: 'SafeAlert needs the camera so you can photograph or film an incident as evidence.',
      microphonePermission: 'SafeAlert needs the microphone to record video and audio evidence.',
    },
  ],
  // Audio evidence is recorded in the foreground only: no background audio mode or foreground service.
  ['expo-audio', { microphonePermission: 'SafeAlert needs the microphone to record audio evidence.', enableBackgroundPlayback: false, enableBackgroundRecording: false }],
  [
    'expo-build-properties',
    {
      // Required by React Native Firebase on iOS.
      ios: { useFrameworks: 'static' },
      // Local development talks to a plain-HTTP API; production builds never allow cleartext.
      android: { usesCleartextTraffic: !isProduction },
    },
  ],
];
if (firebaseEnabled) {
  // Android status-bar icon for pushes: a white silhouette (assets/notification-icon.png).
  const notificationIcon = { icon: './assets/notification-icon.png', color: '#0B3B66' };
  plugins.push(
    '@react-native-firebase/app',
    ['@react-native-firebase/messaging', { android: { notificationIcon: notificationIcon.icon, notificationColor: notificationIcon.color } }],
    ['./plugins/withNotificationIcon', notificationIcon],
  );
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'SafeAlert',
  slug: 'safealert',
  scheme: 'safealert',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'com.safealert.citizen',
    supportsTablet: true,
    ...(hasIosFirebase ? { googleServicesFile: iosServicesFile } : {}),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      // Lets a development build reach an API on the local network; stripped for production.
      ...(isProduction ? {} : { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } }),
    },
  },
  android: {
    package: 'com.safealert.citizen',
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#0B3B66' },
    ...(hasAndroidFirebase ? { googleServicesFile: androidServicesFile } : {}),
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'CAMERA',
      'RECORD_AUDIO',
      'POST_NOTIFICATIONS',
      'INTERNET',
      'ACCESS_NETWORK_STATE',
    ],
    // Added by dependencies but not needed: photos/videos come through the system picker.
    blockedPermissions: ['android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
    ...(process.env.GOOGLE_MAPS_API_KEY
      ? { config: { googleMaps: { apiKey: process.env.GOOGLE_MAPS_API_KEY } } }
      : {}),
  },
  plugins,
  extra: {
    appEnv: APP_ENV,
    firebaseConfigured: firebaseEnabled,
  },
});
