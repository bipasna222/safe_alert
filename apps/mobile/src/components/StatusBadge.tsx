import { StyleSheet, View } from 'react-native';
import { radius, spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { toneColors, type Tone } from './Banner';
import { Icon, type IconName } from './Icon';

/** Status pill: colour + icon + words, so it never relies on colour alone. */
export function StatusBadge({ label, tone, icon }: { label: string; tone: Tone; icon: IconName }) {
  const { colors } = useTheme();
  const t = toneColors(tone);
  return (
    <View style={[styles.badge, { backgroundColor: colors[t.bg] }]} accessible accessibilityLabel={label}>
      <Icon name={icon} size={16} color={colors[t.fg]} />
      <AppText variant="label" color={t.fg}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
  },
});
