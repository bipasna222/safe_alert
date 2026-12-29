import { StyleSheet, View } from 'react-native';
import type { Report } from '@/api';
import { AppText, Card, Icon, StatusBadge } from '@/components';
import { useI18n } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { categoryIcon, categoryLabelKey } from './categories';
import { statusLabelKey, statusStyle } from './status';

export function ReportListItem({ report, onPress }: { report: Report; onPress: () => void }) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  const category = t(categoryLabelKey(report.kind, report.category));
  const status = t(statusLabelKey(report.status));
  const style = statusStyle(report.status);
  const when = formatDateTime(report.createdAt, language);
  const kindLabel = t(report.kind === 'disaster' ? 'reports.kind.disaster' : 'reports.kind.police');
  const caseLabel = report.kind === 'police' ? t('reports.caseNumber', { number: report.caseNumber }) : null;
  const isSos = report.kind === 'police' && report.isSos;

  return (
    <Card
      testID={`report-item-${report.id}`}
      onPress={onPress}
      accessibilityLabel={[kindLabel, category, isSos ? t('reports.sos') : null, status, when, caseLabel].filter(Boolean).join(', ')}
    >
      <View style={styles.top}>
        <View style={[styles.icon, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name={categoryIcon(report.kind, report.category)} color={colors.text} />
        </View>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{category}</AppText>
          <AppText variant="caption" color="textMuted">
            {kindLabel} · {when}
          </AppText>
        </View>
        {isSos ? (
          <View style={[styles.sos, { backgroundColor: colors.danger }]}>
            <AppText variant="label" color="onDanger">
              {t('reports.sos')}
            </AppText>
          </View>
        ) : null}
      </View>
      <AppText numberOfLines={2} color="textMuted">
        {report.description}
      </AppText>
      <View style={styles.bottom}>
        <StatusBadge label={status} tone={style.tone} icon={style.icon} />
        {caseLabel ? (
          <AppText variant="caption" color="textMuted">
            {caseLabel}
          </AppText>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  sos: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 6 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
});
