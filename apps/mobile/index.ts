import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import App from './src/app/App';
import { registerBackgroundPushHandler } from './src/features/push/pushService';

// Keep the native splash until the first React frame (App hides it).
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
// FCM background handler must be registered before the app component mounts.
registerBackgroundPushHandler();

registerRootComponent(App);
