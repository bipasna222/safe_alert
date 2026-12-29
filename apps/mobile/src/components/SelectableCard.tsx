import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TOUCH, radius, spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export interface SelectableCardProps {
  title: string;
  description?: string;
  icon?: IconName;
  selected: boolean;
  onPress: () => void;
  testID?: string;
}

/** One option of a single-choice group (category, severity). Exposed as a radio button. */
export function SelectableCard({ title, description, icon, selected, onPress, testID }: SelectableCardProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={description ? `${title}. ${description}` : title}
      android_ripple={{ color: colors.overlay }}
      style={({ pressed }) => [
        styles.card,
        {
          borderColor: selected ? colors.primary : colors.border,
          borderWidth: selected ? 2.5 : 1.5,
          backgroundColor: selected ? colors.primarySoft : colors.surface,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      {icon ? (
        <View style={[styles.icon, { backgroundColor: selected ? colors.primary : colors.surfaceMuted }]}>
          <Icon name={icon} size={24} color={selected ? colors.onPrimary : colors.text} />
        </View>
      ) : null}
      <View style={styles.text}>
        <AppText variant="bodyStrong" color={selected ? 'onPrimarySoft' : 'text'}>
          {title}
        </AppText>
        {description ? (
          <AppText variant="caption" color={selected ? 'onPrimarySoft' : 'textMuted'}>
            {description}
          </AppText>
        ) : null}
      </View>
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} color={selected ? colors.primary : colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, minHeight: MIN_TOUCH + 16 },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
});
