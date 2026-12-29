import { ActivityIndicator, StatusBar, StyleSheet, View } from 'react-native';
import { AppText } from '@/components';
import { useT } from '@/i18n';
import { spacing } from '@/theme';
import { BrandMark } from './BrandMark';

/**
 * Shown while the app restores the session (after the native splash hides). Same brand colour
 * as the native splash, so the hand-over is seamless.
 */
export function SplashScreen() {
  const t = useT();
  return (
    <View style={styles.container} testID="splash-screen" accessible accessibilityLabel={`${t('common.appName')}. ${t('common.loading')}`}>
      <StatusBar barStyle="light-content" />
      <BrandMark size={104} />
      <AppText variant="display" style={styles.light}>
        {t('common.appName')}
      </AppText>
      <AppText variant="body" style={styles.tagline}>
        {t('splash.tagline')}
      </AppText>
      <ActivityIndicator color="#FFFFFF" style={styles.spinner} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B3B66', alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  light: { color: '#FFFFFF' },
  tagline: { color: '#DCE9F7' },
  spinner: { marginTop: spacing.xl },
});
