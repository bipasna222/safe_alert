import { StyleSheet, View } from 'react-native';
import { AppText } from '@/components';
import { spacing } from '@/theme';
import { BrandMark } from '../onboarding/BrandMark';

export function AuthHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.header}>
      <BrandMark size={56} />
      <AppText variant="title">{title}</AppText>
      {subtitle ? <AppText color="textMuted">{subtitle}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({ header: { gap: spacing.sm, marginTop: spacing.md } });
