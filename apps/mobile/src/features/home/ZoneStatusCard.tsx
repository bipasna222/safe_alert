import { useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/api';
import { queryKeys } from '@/app/queryClient';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { AppText, Banner, Card } from '@/components';
import { useT } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { openAppSettings } from '../location/locationService';
import { useDeviceFix, useLocationPermission } from '../location/useLocation';

/**
 * "Am I in a danger zone?" — the device position checked against APPROVED zones only
 * (GET /zones/active?lng&lat). Zones are drawn by officials; nothing here infers an area.
 */
export function ZoneStatusCard() {
  const t = useT();
  const { colors } = useTheme();
  const navigation = useNavigation();
  const { permission, request } = useLocationPermission();
  const { state, fix, locate } = useDeviceFix();
  const granted = permission?.state === 'granted';

  useEffect(() => {
    if (granted && state.status === 'idle') void locate();
  }, [granted, state.status, locate]);

  const zones = useQuery({
    queryKey: fix ? queryKeys.zonesAt(fix.latitude, fix.longitude) : ['zones', 'none'],
    queryFn: () => api.zones.active({ lat: fix!.latitude, lng: fix!.longitude, limit: 5 }),
    enabled: Boolean(fix),
    refetchInterval: 5 * 60_000,
  });

  let content;
  if (!permission || (granted && (state.status === 'idle' || (state.status === 'locating' && !fix)))) {
    content = (
      <View style={styles.row} accessible accessibilityLabel={t('home.zone.checking')}>
        <ActivityIndicator color={colors.primary} />
        <AppText color="textMuted" style={styles.flex}>
          {t('home.zone.checking')}
        </AppText>
      </View>
    );
  } else if (!granted) {
    content = (
      <Banner
        tone="neutral"
        icon="location-outline"
        message={t('home.zone.noLocation')}
        action={{
          label: permission.state === 'blocked' ? t('common.openSettings') : t('home.zone.enable'),
          onPress: () => void (permission.state === 'blocked' ? openAppSettings() : request()),
        }}
      />
    );
  } else if (state.status === 'error' && !fix) {
    content = (
      <Banner
        tone="warning"
        message={t(state.reason === 'services_disabled' ? 'location.services.body' : 'location.failed')}
        action={{ label: t('location.refresh'), onPress: () => void locate() }}
      />
    );
  } else if (zones.isPending) {
    content = (
      <View style={styles.row}>
        <ActivityIndicator color={colors.primary} />
        <AppText color="textMuted" style={styles.flex}>
          {t('home.zone.checking')}
        </AppText>
      </View>
    );
  } else if (zones.isError) {
    content = <Banner tone="warning" message={t('home.zone.error')} action={{ label: t('common.retry'), onPress: () => void zones.refetch() }} />;
  } else {
    const inside = zones.data.items[0];
    content = inside ? (
      <Banner
        testID="zone-inside"
        tone="danger"
        icon="warning"
        message={t('home.zone.inside', { title: inside.title })}
        action={{
          label: t('home.zone.insideAction'),
          onPress: () => navigation.navigate('EmergencyWarning', { zoneId: inside.id, audience: 'inside_zone', hazardType: inside.hazardType, title: inside.title }),
        }}
      />
    ) : (
      <Banner testID="zone-none" tone="success" message={t('home.zone.none')} />
    );
  }

  return (
    <Card testID="zone-status-card">
      <AppText variant="heading">{t('home.zone.title')}</AppText>
      {content}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
