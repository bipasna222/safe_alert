import { StyleSheet, View } from 'react-native';
import type { ReportKind, TimelineEntry } from '@/api';
import { AppText, Icon, StatusBadge } from '@/components';
import { useI18n } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { progressSteps, statusDescriptionKey, statusLabelKey, statusStyle } from './status';

/** Current status in words, plus the path the report has taken and what usually comes next. */
export function StatusTracker({ kind, status }: { kind: ReportKind; status: string }) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const style = statusStyle(status);
  const steps = progressSteps(kind, status);

  return (
    <View style={styles.gap} testID="status-tracker">
      <StatusBadge label={t(statusLabelKey(status))} tone={style.tone} icon={style.icon} />
      <AppText color="textMuted">{t(statusDescriptionKey(status))}</AppText>
      <View style={styles.steps} accessibilityRole="list">
        {steps.map((step, index) => {
          const done = step.state === 'done';
          const current = step.state === 'current';
          const label = t(statusLabelKey(step.status));
          const a11y = done ? t('report.detail.stepDone', { step: label }) : current ? t('report.detail.stepCurrent', { step: label }) : t('report.detail.stepUpcoming', { step: label });
          return (
            <View key={`${step.status}-${index}`} style={styles.step} accessible accessibilityLabel={a11y}>
              <View style={styles.rail}>
                <View
                  style={[
                    styles.node,
                    { borderColor: done || current ? colors.primary : colors.border, backgroundColor: done ? colors.primary : colors.surface },
                  ]}
                >
                  {done ? <Icon name="checkmark" size={14} color={colors.onPrimary} /> : current ? <View style={[styles.inner, { backgroundColor: colors.primary }]} /> : null}
                </View>
                {index < steps.length - 1 ? <View style={[styles.line, { backgroundColor: done ? colors.primary : colors.border }]} /> : null}
              </View>
              <AppText variant={current ? 'bodyStrong' : 'body'} color={done || current ? 'text' : 'textMuted'} style={styles.stepText}>
                {label}
              </AppText>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** Citizen-facing updates (backend `timeline`), newest first. */
export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  if (entries.length === 0) return <AppText color="textMuted">{t('report.detail.noUpdates')}</AppText>;
  const newestFirst = [...entries].reverse();
  return (
    <View style={styles.gap} testID="timeline">
      {newestFirst.map((entry) => (
        <View key={entry.id} style={[styles.entry, { borderLeftColor: colors.primary }]} accessible>
          <AppText variant="caption" color="textMuted">
            {formatDateTime(entry.createdAt, language)}
            {entry.status ? ` · ${t(statusLabelKey(entry.status))}` : ''}
          </AppText>
          <AppText>{entry.message}</AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.sm },
  steps: { marginTop: spacing.xs },
  step: { flexDirection: 'row', gap: spacing.md, minHeight: 40 },
  rail: { alignItems: 'center', width: 24 },
  node: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  inner: { width: 10, height: 10, borderRadius: 5 },
  line: { width: 2, flex: 1, minHeight: 12 },
  stepText: { flex: 1, paddingTop: 1, paddingBottom: spacing.sm },
  entry: { borderLeftWidth: 3, paddingLeft: spacing.md, gap: 2 },
});
