import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { errorMessageKey } from '@/api/errors';
import { useAuth } from '@/auth/AuthProvider';
import { AppText, Banner, Button, Card, ListRow, Screen, SegmentedControl, useToast } from '@/components';
import { env } from '@/config/env';
import { useI18n, type Language, type TranslationKey } from '@/i18n';
import type { RootStackParamList, TabParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { openAppSettings } from '../location/locationService';
import { useLocationPermission } from '../location/useLocation';
import { usePush } from '../push/PushProvider';

type Props = CompositeScreenProps<BottomTabScreenProps<TabParamList, 'Profile'>, NativeStackScreenProps<RootStackParamList>>;

export function ProfileScreen({ navigation }: Props) {
  const { t, language } = useI18n();
  const toast = useToast();
  const { user, setUser, refreshUser, signOut } = useAuth();
  const { permission: location } = useLocationPermission();
  const { permission: push } = usePush();
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [signingOut, setSigningOut] = useState<'one' | 'all' | null>(null);

  useFocusEffect(
    useCallback(() => {
      refreshUser()
        .then(() => setLoadError(null))
        .catch((error: unknown) => setLoadError(error));
    }, [refreshUser]),
  );

  const changeLanguage = async (next: Language) => {
    if (next === language) return;
    setSavingLanguage(true);
    try {
      setUser(await api.profile.update({ language: next }));
    } catch (error) {
      toast.show(t(errorMessageKey(error)), { tone: 'danger' });
    } finally {
      setSavingLanguage(false);
    }
  };

  const confirmSignOut = (everywhere: boolean) =>
    Alert.alert(t('profile.logout.title'), everywhere ? t('profile.logoutAll.body') : t('profile.logout.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: everywhere ? t('profile.logoutAll') : t('profile.logout'),
        style: 'destructive',
        onPress: () => {
          setSigningOut(everywhere ? 'all' : 'one');
          signOut({ everywhere })
            .then(({ serverConfirmed }) => {
              if (!serverConfirmed) toast.show(t('profile.logout.offline'), { tone: 'warning' });
            })
            .catch((error: unknown) => {
              setSigningOut(null);
              toast.show(t(errorMessageKey(error)), { tone: 'danger' });
            });
        },
      },
    ]);

  const locationLabel: TranslationKey = !location
    ? 'profile.permission.undetermined'
    : location.state === 'granted'
      ? location.approximate
        ? 'profile.permission.approximate'
        : 'profile.permission.granted'
      : location.state === 'undetermined'
        ? 'profile.permission.undetermined'
        : 'profile.permission.denied';
  const pushLabel: TranslationKey =
    push === 'granted' ? 'profile.permission.granted' : push === 'undetermined' ? 'profile.permission.undetermined' : push === 'unavailable' ? 'notifications.notConfigured' : 'profile.permission.denied';

  return (
    <Screen testID="profile-screen">
      <AppText variant="title">{t('profile.title')}</AppText>
      {loadError && !user ? <Banner tone="warning" message={`${t('profile.loadError')} ${t(errorMessageKey(loadError))}`} /> : null}

      <Card>
        <AppText variant="heading">{t('profile.account')}</AppText>
        <ListRow title={t('profile.name')} value={user?.displayName ?? '—'} testID="profile-name" />
        <ListRow
          title={t('profile.phone')}
          value={user?.phone ? `${user.phone} · ${t(user.phoneVerified ? 'profile.phoneVerified' : 'profile.phoneUnverified')}` : t('profile.notProvided')}
        />
        <ListRow title={t('profile.email')} value={user?.email ?? t('profile.notProvided')} />
        <Button label={t('profile.edit')} icon="create-outline" variant="secondary" onPress={() => navigation.navigate('EditProfile')} testID="profile-edit" />
      </Card>

      {user?.pseudonym ? (
        <Card testID="profile-pseudonym">
          <AppText variant="heading">{t('profile.privacy.title')}</AppText>
          <AppText variant="title" selectable>
            {user.pseudonym}
          </AppText>
          <AppText color="textMuted">{t('profile.privacy.body')}</AppText>
        </Card>
      ) : null}

      <Card>
        <AppText variant="heading">{t('profile.language')}</AppText>
        <SegmentedControl
          testID="profile-language"
          accessibilityLabel={t('profile.language')}
          value={language}
          onChange={(value) => void changeLanguage(value)}
          options={[
            { value: 'en', label: t('profile.language.en') },
            { value: 'ne', label: t('profile.language.ne') },
          ]}
        />
        {savingLanguage ? <AppText variant="caption" color="textMuted">{t('common.loading')}</AppText> : null}
      </Card>

      <Card>
        <AppText variant="heading">{t('profile.permissions')}</AppText>
        <ListRow icon="location-outline" title={t('profile.permission.location')} value={t(locationLabel)} />
        <ListRow icon="notifications-outline" title={t('profile.permission.notifications')} value={t(pushLabel)} />
        <Button label={t('profile.permission.change')} variant="ghost" icon="settings-outline" onPress={() => void openAppSettings()} />
      </Card>

      <Card>
        <AppText variant="heading">{t('profile.security')}</AppText>
        <ListRow icon="key-outline" title={t('profile.changePassword')} onPress={() => navigation.navigate('ChangePassword')} testID="profile-change-password" />
      </Card>

      <View style={styles.actions}>
        <Button label={t('profile.logout')} icon="log-out-outline" variant="danger" onPress={() => confirmSignOut(false)} loading={signingOut === 'one'} testID="profile-logout" />
        <Button label={t('profile.logoutAll')} variant="ghost" onPress={() => confirmSignOut(true)} loading={signingOut === 'all'} testID="profile-logout-all" />
      </View>
      <AppText variant="caption" color="textMuted" align="center">
        {t('profile.version', { version: env.appVersion })}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({ actions: { gap: spacing.sm } });
