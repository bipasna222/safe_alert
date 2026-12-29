/** Environment variables this app reads. See .env.example. */
declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_API_URL?: string;
    EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME?: string;
    EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET?: string;
    EXPO_PUBLIC_CLOUDINARY_FOLDER?: string;
    /** Build-time only (app.config.ts). */
    APP_ENV?: string;
    GOOGLE_MAPS_API_KEY?: string;
    GOOGLE_SERVICES_JSON?: string;
    GOOGLE_SERVICES_PLIST?: string;
  }
}
