import { StyleSheet, View } from 'react-native';
import { radius, spacing, useTheme, type Palette } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export type Tone = 'info' | 'warning' | 'danger' | 'success' | 'neutral';

const TONES: Record<Tone, { bg: keyof Palette; fg: keyof Palette; icon: IconName }> = {
  info: { bg: 'infoSoft', fg: 'onInfoSoft', icon: 'information-circle' },
  warning: { bg: 'warningSoft', fg: 'onWarningSoft', icon: 'warning' },
  danger: { bg: 'dangerSoft', fg: 'onDangerSoft', icon: 'alert-circle' },
  success: { bg: 'successSoft', fg: 'onSuccessSoft', icon: 'checkmark-circle' },
  neutral: { bg: 'surfaceMuted', fg: 'text', icon: 'information-circle-outline' },
};

export const toneColors = (tone: Tone) => TONES[tone];

export interface BannerProps {
  tone?: Tone;
  title?: string;
  message: string;
  icon?: IconName;
  action?: { label: string; onPress: () => void };
  testID?: string;
}

/** Inline message. Warnings and errors are announced to screen readers when they appear. */
export function Banner({ tone = 'info', title, message, icon, action, testID }: BannerProps) {
  const { colors } = useTheme();
  const t = TONES[tone];
  const urgent = tone === 'danger' || tone === 'warning';
  return (
    <View
      testID={testID}
      style={[styles.banner, { backgroundColor: colors[t.bg] }]}
      accessibilityRole={urgent ? 'alert' : undefined}
      accessibilityLiveRegion={urgent ? 'polite' : 'none'}
    >
      <View style={styles.row}>
        <Icon name={icon ?? t.icon} color={colors[t.fg]} />
        <View style={styles.text}>
          {title ? (
            <AppText variant="bodyStrong" color={t.fg}>
              {title}
            </AppText>
          ) : null}
          <AppText variant="body" color={t.fg}>
            {message}
          </AppText>
        </View>
      </View>
      {action ? <Button label={action.label} onPress={action.onPress} variant="secondary" compact /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radius.md, padding: spacing.md, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  text: { flex: 1, gap: 2 },
});
