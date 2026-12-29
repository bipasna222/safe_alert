import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { errorMessageKey, isNetworkError } from '@/api/errors';
import { useT } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export function LoadingState({ label, testID }: { label?: string; testID?: string }) {
  const { colors } = useTheme();
  const t = useT();
  const text = label ?? t('common.loading');
  return (
    <View style={styles.center} testID={testID ?? 'loading-state'} accessible accessibilityRole="progressbar" accessibilityLabel={text}>
      <ActivityIndicator size="large" color={colors.primary} />
      <AppText color="textMuted" align="center">
        {text}
      </AppText>
    </View>
  );
}

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  testID?: string;
}

export function EmptyState({ icon, title, body, action, testID }: EmptyStateProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.center} testID={testID ?? 'empty-state'}>
      <View style={[styles.iconCircle, { backgroundColor: colors.surfaceMuted }]}>
        <Icon name={icon} size={36} color={colors.textMuted} />
      </View>
      <AppText variant="heading" align="center">
        {title}
      </AppText>
      {body ? (
        <AppText color="textMuted" align="center">
          {body}
        </AppText>
      ) : null}
      {action ? <Button label={action.label} onPress={action.onPress} style={styles.action} /> : null}
    </View>
  );
}

export interface ErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
  testID?: string;
}

/** Full-area error with a retry. Says whether it is a connection problem, in plain words. */
export function ErrorState({ error, title, onRetry, retrying, testID }: ErrorStateProps) {
  const { colors } = useTheme();
  const t = useT();
  const offline = isNetworkError(error);
  return (
    <View style={styles.center} testID={testID ?? 'error-state'} accessibilityRole="alert">
      <View style={[styles.iconCircle, { backgroundColor: colors.dangerSoft }]}>
        <Icon name={offline ? 'cloud-offline-outline' : 'alert-circle-outline'} size={36} color={colors.onDangerSoft} />
      </View>
      {title ? (
        <AppText variant="heading" align="center">
          {title}
        </AppText>
      ) : null}
      <AppText color="textMuted" align="center">
        {t(errorMessageKey(error))}
      </AppText>
      {onRetry ? <Button label={t('common.retry')} onPress={onRetry} loading={retrying} variant="secondary" icon="refresh" style={styles.action} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  iconCircle: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  action: { alignSelf: 'stretch', marginTop: spacing.sm },
});
