import { StyleSheet, View } from 'react-native';
import { useT } from '@/i18n';
import { radius, spacing, useTheme } from '@/theme';
import { AppText } from './AppText';

/** "Step 2 of 4 · Location" with a progress bar. */
export function StepHeader({ current, total, label }: { current: number; total: number; label: string }) {
  const { colors } = useTheme();
  const t = useT();
  const text = `${t('report.step', { current, total })} · ${label}`;
  return (
    <View
      style={styles.wrapper}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={text}
      accessibilityValue={{ min: 0, max: total, now: current }}
    >
      <AppText variant="label" color="textMuted">
        {text}
      </AppText>
      <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
        <View style={[styles.fill, { backgroundColor: colors.primary, width: `${(current / total) * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  track: { height: 6, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
});
