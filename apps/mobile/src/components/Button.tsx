import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { MIN_TOUCH, radius, spacing, useTheme, type Palette } from '@/theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'emergency';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

function colorsFor(variant: ButtonVariant, c: Palette): { bg: string; fg: keyof Palette; border: string } {
  switch (variant) {
    case 'primary':
      return { bg: c.primary, fg: 'onPrimary', border: c.primary };
    case 'danger':
      return { bg: c.danger, fg: 'onDanger', border: c.danger };
    case 'emergency':
      return { bg: c.emergency, fg: 'onEmergency', border: c.emergency };
    case 'secondary':
      return { bg: c.surface, fg: 'primary', border: c.primary };
    case 'ghost':
      return { bg: 'transparent', fg: 'primary', border: 'transparent' };
  }
}

export function Button({ label, onPress, variant = 'primary', icon, loading = false, disabled = false, accessibilityLabel, accessibilityHint, testID, style, compact = false }: ButtonProps) {
  const { colors } = useTheme();
  const palette = colorsFor(variant, colors);
  const inactive = disabled || loading;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      android_ripple={{ color: colors.overlay }}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : null,
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: disabled && !loading ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator color={colors[palette.fg]} />
        ) : icon ? (
          <Icon name={icon} size={20} color={colors[palette.fg]} />
        ) : null}
        <AppText variant="bodyStrong" color={palette.fg} align="center" style={styles.label}>
          {label}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH + 4,
    borderRadius: radius.md,
    borderWidth: 1.5,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    justifyContent: 'center',
  },
  compact: { minHeight: MIN_TOUCH, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  label: { flexShrink: 1 },
});
