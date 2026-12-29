import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TOUCH, spacing, useTheme, type Palette } from '@/theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export interface ListRowProps {
  title: string;
  value?: string;
  icon?: IconName;
  onPress?: () => void;
  right?: ReactNode;
  tone?: keyof Palette;
  accessibilityHint?: string;
  testID?: string;
}

/** Label/value row for settings and summaries. Pressable rows get a chevron. */
export function ListRow({ title, value, icon, onPress, right, tone = 'text', accessibilityHint, testID }: ListRowProps) {
  const { colors } = useTheme();
  const content = (
    <>
      {icon ? <Icon name={icon} color={colors[tone]} /> : null}
      <View style={styles.text}>
        <AppText variant={value ? 'caption' : 'body'} color={value ? 'textMuted' : tone}>
          {title}
        </AppText>
        {value ? <AppText variant="body">{value}</AppText> : null}
      </View>
      {right}
      {onPress ? <Icon name="chevron-forward" color={colors.textMuted} /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.row} testID={testID} accessible accessibilityLabel={value ? `${title}: ${value}` : title}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={value ? `${title}: ${value}` : title}
      accessibilityHint={accessibilityHint}
      android_ripple={{ color: colors.overlay }}
      style={({ pressed }) => [styles.row, pressed ? { opacity: 0.7 } : null]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: MIN_TOUCH + 8, paddingVertical: spacing.sm },
  text: { flex: 1, gap: 2 },
});
