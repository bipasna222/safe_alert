import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '@/auth/AuthProvider';
import { Icon, type IconName } from '@/components';
import { ForgotPasswordScreen, ResetPasswordScreen } from '@/features/auth/PasswordResetScreens';
import { LoginScreen } from '@/features/auth/LoginScreen';
import { RegisterScreen } from '@/features/auth/RegisterScreen';
import { HomeScreen } from '@/features/home/HomeScreen';
import { NotificationsScreen } from '@/features/notifications/NotificationsScreen';
import { useUnreadCount } from '@/features/notifications/useNotifications';
import { OnboardingScreen } from '@/features/onboarding/OnboardingScreen';
import { useOnboarding } from '@/features/onboarding/OnboardingProvider';
import { SplashScreen } from '@/features/onboarding/SplashScreen';
import { ChangePasswordScreen } from '@/features/profile/ChangePasswordScreen';
import { EditProfileScreen } from '@/features/profile/EditProfileScreen';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { ReportFlowScreen } from '@/features/reports/flow/ReportFlowScreen';
import { ReportDetailScreen } from '@/features/reports/ReportDetailScreen';
import { ReportsScreen } from '@/features/reports/ReportsScreen';
import { ReportSuccessScreen } from '@/features/reports/ReportSuccessScreen';
import { EmergencyWarningScreen } from '@/features/safety/EmergencyWarningScreen';
import { SafetyScreen } from '@/features/safety/SafetyScreen';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const TAB_ICONS: Record<keyof TabParamList, [IconName, IconName]> = {
  Home: ['home', 'home-outline'],
  Reports: ['document-text', 'document-text-outline'],
  Alerts: ['notifications', 'notifications-outline'],
  Safety: ['medkit', 'medkit-outline'],
  Profile: ['person-circle', 'person-circle-outline'],
};

function useHeaderOptions() {
  const { colors } = useTheme();
  return {
    headerStyle: { backgroundColor: colors.surface },
    headerTintColor: colors.primary,
    headerTitleStyle: { color: colors.text },
    contentStyle: { backgroundColor: colors.background },
  };
}

function MainTabs() {
  const t = useT();
  const { colors } = useTheme();
  const header = useHeaderOptions();
  const unread = useUnreadCount().data ?? 0;

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerStyle: header.headerStyle,
        headerTitleStyle: header.headerTitleStyle,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarIcon: ({ focused, color, size }) => <Icon name={TAB_ICONS[route.name][focused ? 0 : 1]} color={color} size={size} />,
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: t('common.appName'), tabBarLabel: t('tabs.home'), tabBarButtonTestID: 'tab-home' }} />
      <Tab.Screen name="Reports" component={ReportsScreen} options={{ title: t('reports.title'), tabBarLabel: t('tabs.reports'), tabBarButtonTestID: 'tab-reports' }} />
      <Tab.Screen
        name="Alerts"
        component={NotificationsScreen}
        options={{
          title: t('notifications.title'),
          tabBarLabel: t('tabs.alerts'),
          tabBarButtonTestID: 'tab-alerts',
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarAccessibilityLabel: unread > 0 ? `${t('tabs.alerts')}, ${unread} ${t('notifications.unread')}` : t('tabs.alerts'),
        }}
      />
      <Tab.Screen name="Safety" component={SafetyScreen} options={{ title: t('tabs.safety'), tabBarLabel: t('tabs.safety'), tabBarButtonTestID: 'tab-safety' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: t('profile.title'), tabBarLabel: t('tabs.profile'), tabBarButtonTestID: 'tab-profile' }} />
    </Tab.Navigator>
  );
}

/** Switches between onboarding, the signed-out screens and the app, based on stored state. */
export function RootNavigator() {
  const t = useT();
  const header = useHeaderOptions();
  const { status } = useAuth();
  const { onboarded } = useOnboarding();

  if (status === 'loading' || onboarded === null) return <SplashScreen />;

  return (
    <Stack.Navigator screenOptions={{ ...header, headerBackButtonDisplayMode: 'minimal' }}>
      {status !== 'signedIn' ? (
        <>
          {!onboarded ? <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false }} /> : null}
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Register" component={RegisterScreen} options={{ title: '' }} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ title: '' }} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} options={{ title: '' }} />
        </>
      ) : (
        <>
          <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen name="ReportFlow" component={ReportFlowScreen} options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="ReportSuccess" component={ReportSuccessScreen} options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="ReportDetail" component={ReportDetailScreen} options={{ title: t('report.detail.title') }} />
          <Stack.Screen
            name="EmergencyWarning"
            component={EmergencyWarningScreen}
            options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }}
          />
          <Stack.Screen name="EditProfile" component={EditProfileScreen} options={{ title: t('profile.edit.title') }} />
          <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: t('profile.changePassword') }} />
        </>
      )}
    </Stack.Navigator>
  );
}
