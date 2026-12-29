import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Banner, Button, Icon, type IconName } from '@/components';
import { PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { useT, type TranslationKey } from '@/i18n';
import { MAX_CONTENT_WIDTH, radius, spacing, useTheme } from '@/theme';
import { prefs } from '@/utils/storage';
import { requestLocationPermission } from '../location/locationService';
import { BrandMark } from './BrandMark';
import { useOnboarding } from './OnboardingProvider';

interface Page {
  icon: IconName;
  title: TranslationKey;
  body: TranslationKey;
}

const PAGES: readonly Page[] = [
  { icon: 'megaphone', title: 'onboarding.1.title', body: 'onboarding.1.body' },
  { icon: 'location', title: 'onboarding.2.title', body: 'onboarding.2.body' },
  { icon: 'notifications', title: 'onboarding.3.title', body: 'onboarding.3.body' },
];

/** Three short pages, operated with buttons (no swipe-only interaction). */
export function OnboardingScreen() {
  const t = useT();
  const { colors } = useTheme();
  const { complete } = useOnboarding();
  const [index, setIndex] = useState(0);
  const [askingLocation, setAskingLocation] = useState(false);
  const page = PAGES[index] ?? PAGES[0]!;
  const last = index === PAGES.length - 1;
  const isLocationPage = index === 1;

  const next = () => (last ? complete() : setIndex((i) => i + 1));

  const allowLocation = async () => {
    setAskingLocation(true);
    try {
      await requestLocationPermission();
      await prefs.setAskedLocation();
    } finally {
      setAskingLocation(false);
      setIndex((i) => i + 1);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.background }]} testID="onboarding-screen">
      <View style={styles.top}>
        <BrandMark size={44} />
        {!last ? <Button label={t('onboarding.skip')} variant="ghost" compact onPress={complete} testID="onboarding-skip" /> : <View />}
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        <View style={[styles.illustration, { backgroundColor: colors.primarySoft }]}>
          <Icon name={page.icon} size={72} color={colors.onPrimarySoft} />
        </View>
        <AppText variant="title" align="center" testID="onboarding-title">
          {t(page.title)}
        </AppText>
        <AppText color="textMuted" align="center">
          {t(page.body)}
        </AppText>
        {last ? <Banner tone="danger" icon="call" message={t('onboarding.emergencyNote', { number: PRIMARY_EMERGENCY_NUMBER })} /> : null}
      </ScrollView>

      <View style={styles.bottom}>
        <View style={styles.dots} accessible accessibilityLabel={t('onboarding.page', { current: index + 1, total: PAGES.length })}>
          {PAGES.map((p, i) => (
            <View key={p.title} style={[styles.dot, { backgroundColor: i === index ? colors.primary : colors.border, width: i === index ? 24 : 8 }]} />
          ))}
        </View>
        {isLocationPage ? (
          <>
            <Button label={t('location.permission.allow')} icon="location" onPress={() => void allowLocation()} loading={askingLocation} testID="onboarding-allow-location" />
            <Button label={t('location.permission.notNow')} variant="ghost" onPress={next} testID="onboarding-next" />
          </>
        ) : (
          <Button label={last ? t('onboarding.getStarted') : t('common.next')} onPress={next} testID="onboarding-next" />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  body: { flexGrow: 1, justifyContent: 'center', gap: spacing.lg, paddingHorizontal: spacing.xl, width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
  illustration: { width: 160, height: 160, borderRadius: 80, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  bottom: { gap: spacing.sm, padding: spacing.lg, width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xs, marginBottom: spacing.md, minHeight: 8 },
  dot: { height: 8, borderRadius: radius.pill },
});
