import { StyleSheet, View } from 'react-native';
import { useIsOnline } from '@/hooks/useNetwork';
import { useT } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { Icon } from './Icon';

/** Strip shown at the top of every screen while the device is offline. */
export function OfflineBanner() {
  const online = useIsOnline();
  const { colors } = useTheme();
  const t = useT();
  if (online) return null;
  return (
    <View
      testID="offline-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.bar, { backgroundColor: colors.warningSoft }]}
    >
      <Icon name="cloud-offline" size={18} color={colors.onWarningSoft} />
      <View style={styles.flex}>
        <AppText variant="label" color="onWarningSoft">
          {t('network.offline')}
        </AppText>
        <AppText variant="caption" color="onWarningSoft">
          {t('network.offlineDetail')}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  flex: { flex: 1 },
});
