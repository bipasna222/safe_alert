import Constants from 'expo-constants';

/**
 * Runtime configuration. `EXPO_PUBLIC_*` variables are inlined into the bundle by Expo at build
 * time — each must be read with a literal `process.env.EXPO_PUBLIC_X` for that to work — so
 * they are public by definition. Never put a secret here.
 */

const trimSlash = (value: string) => value.trim().replace(/\/+$/, '');

const extra = (Constants.expoConfig?.extra ?? {}) as { appEnv?: string; firebaseConfigured?: boolean; iosCriticalAlerts?: boolean };

export const env = {
  appEnv: extra.appEnv ?? 'development',
  apiUrl: trimSlash(process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4000/api/v1'),
  cloudinary: {
    cloudName: (process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME ?? '').trim(),
    uploadPreset: (process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET ?? '').trim(),
    folder: (process.env.EXPO_PUBLIC_CLOUDINARY_FOLDER ?? 'safealert/reports').trim(),
  },
  firebaseConfigured: extra.firebaseConfigured === true,
  /** Built with Apple's Critical Alerts entitlement (app.config.ts, IOS_CRITICAL_ALERTS). */
  iosCriticalAlerts: extra.iosCriticalAlerts === true,
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
} as const;

export const isCloudinaryConfigured = (): boolean =>
  env.cloudinary.cloudName.length > 0 && env.cloudinary.uploadPreset.length > 0;
