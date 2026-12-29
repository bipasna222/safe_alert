import { DarkTheme, DefaultTheme, NavigationContainer, type Theme as NavigationTheme } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as ExpoSplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '@/auth/AuthProvider';
import { ToastProvider } from '@/components';
import { OnboardingProvider } from '@/features/onboarding/OnboardingProvider';
import { PushProvider } from '@/features/push/PushProvider';
import { I18nProvider } from '@/i18n';
import { flushPendingNavigation, navigationRef } from '@/navigation/navigationRef';
import { RootNavigator } from '@/navigation/RootNavigator';
import { useTheme } from '@/theme';
import { createQueryClient, wireQueryLifecycle } from './queryClient';

function useNavigationTheme(): NavigationTheme {
  const { colors, isDark } = useTheme();
  return useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, primary: colors.primary, background: colors.background, card: colors.surface, text: colors.text, border: colors.border, notification: colors.danger },
    };
  }, [colors, isDark]);
}

function Navigation() {
  const theme = useNavigationTheme();
  return (
    <NavigationContainer ref={navigationRef} theme={theme} onReady={flushPendingNavigation}>
      <StatusBar style="auto" />
      <RootNavigator />
    </NavigationContainer>
  );
}

export default function App() {
  const [queryClient] = useState(createQueryClient);

  useEffect(() => wireQueryLifecycle(), []);
  // Drop cached queries (and their expiry timers) if the root ever unmounts, e.g. in tests.
  useEffect(() => () => queryClient.clear(), [queryClient]);
  // The JS splash looks identical to the native one, so hide the native one as soon as we render.
  useEffect(() => {
    void ExpoSplashScreen.hideAsync().catch(() => undefined);
  }, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <ToastProvider>
            <OnboardingProvider>
              <AuthProvider>
                <PushProvider>
                  <Navigation />
                </PushProvider>
              </AuthProvider>
            </OnboardingProvider>
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
