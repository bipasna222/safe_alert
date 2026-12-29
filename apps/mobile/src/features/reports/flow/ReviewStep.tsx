import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StackActions, type CompositeScreenProps } from '@react-navigation/native';
import { StyleSheet, View } from 'react-native';
import { errorMessageKey, isApiError, isNetworkError } from '@/api/errors';
import { useAuth } from '@/auth/AuthProvider';
import { AppText, Banner, Button, Card, Screen, StepHeader, callNumber } from '@/components';
import { PointPreviewMap } from '@/components/map/PointPreviewMap';
import { PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { useIsOnline } from '@/hooks/useNetwork';
import { useT } from '@/i18n';
import type { ReportFlowParamList, RootStackParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { formatCoordinates } from '@/utils/geo';
import { buildSubmission } from '../draft';
import { findOption } from '../categories';
import { useReportFlow } from '../ReportFlowProvider';
import { useSubmitReport } from '../useReports';
import { sourceLabelKey } from './LocationStep';

type Props = CompositeScreenProps<NativeStackScreenProps<ReportFlowParamList, 'Review'>, NativeStackScreenProps<RootStackParamList>>;

const STEP_FOR_MISSING = { category: 'Category', location: 'Location', description: 'Details', uploads: 'Details' } as const;

export function ReviewStep({ navigation }: Props) {
  const t = useT();
  const online = useIsOnline();
  const { user } = useAuth();
  const { draft, allowExit } = useReportFlow();
  const submit = useSubmitReport();
  const option = findOption(draft.kind, draft.categoryId);

  const send = () => {
    const built = buildSubmission(draft);
    if (!built.ok) {
      navigation.navigate(STEP_FOR_MISSING[built.missing]);
      return;
    }
    submit.mutate(
      { submission: built.submission, idempotencyKey: draft.idempotencyKey },
      {
        onSuccess: ({ report, replayed }) => {
          allowExit();
          // Replace the whole flow so "back" from the confirmation cannot re-open the form.
          navigation.getParent()?.dispatch(
            StackActions.replace('ReportSuccess', { kind: report.kind, id: report.id, replayed, ...(report.kind === 'police' ? { caseNumber: report.caseNumber } : {}) }),
          );
        },
      },
    );
  };

  const noStation = isApiError(submit.error, 'NO_STATION_AVAILABLE');

  return (
    <Screen
      testID="report-review-step"
      footer={
        <Button
          label={submit.isPending ? t('report.review.submitting') : submit.isError ? t('common.retry') : t('report.review.submit')}
          icon="send"
          onPress={send}
          loading={submit.isPending}
          testID="review-submit"
        />
      }
    >
      <StepHeader current={4} total={4} label={t('report.steps.review')} />
      <AppText variant="title">{t('report.review.heading')}</AppText>

      {!online ? <Banner tone="warning" message={t('errors.offline')} testID="review-offline" /> : null}
      {submit.isError ? (
        <Banner
          testID="review-error"
          tone="danger"
          title={t('report.review.failed')}
          message={`${noStation ? t('errors.noStation', { number: PRIMARY_EMERGENCY_NUMBER }) : t(errorMessageKey(submit.error))}${
            !noStation && (isNetworkError(submit.error) || (isApiError(submit.error) && submit.error.status >= 500)) ? `\n${t('report.review.safeRetry')}` : ''
          }`}
          {...(noStation ? { action: { label: t('common.call', { number: PRIMARY_EMERGENCY_NUMBER }), onPress: () => void callNumber(PRIMARY_EMERGENCY_NUMBER, t) } } : {})}
        />
      ) : null}

      <Card>
        <SummaryRow label={t('report.review.category')} value={option ? t(option.labelKey) : '—'} onEdit={() => navigation.navigate('Category')} />
      </Card>

      <Card>
        <SummaryRow
          label={t('report.review.location')}
          value={draft.incident ? formatCoordinates(draft.incident) : t('report.location.notSet')}
          onEdit={() => navigation.navigate('Location')}
        />
        {draft.incident ? (
          <>
            <PointPreviewMap incident={draft.incident} reporter={draft.reporterFix} label={`${t('report.review.location')}: ${formatCoordinates(draft.incident)}`} height={150} />
            <AppText variant="caption" color="textMuted">
              {t(sourceLabelKey(draft.incident.source))}
            </AppText>
          </>
        ) : null}
        {draft.address.trim() ? <AppText>{draft.address.trim()}</AppText> : null}
      </Card>

      <Card>
        <SummaryRow label={t('report.review.description')} value={draft.description.trim()} onEdit={() => navigation.navigate('Details')} />
        {draft.kind === 'disaster' && draft.severity ? <SummaryRow label={t('report.review.severity')} value={t(`severity.${draft.severity}`)} /> : null}
        <SummaryRow label={t('report.review.evidence')} value={String(draft.evidence.filter((item) => item.status === 'uploaded').length)} />
      </Card>

      <Banner
        tone="info"
        icon="eye-off"
        message={user?.pseudonym ? t('report.review.privacy', { pseudonym: user.pseudonym }) : t('report.review.privacyNoId')}
        testID="review-privacy"
      />
    </Screen>
  );
}

function SummaryRow({ label, value, onEdit }: { label: string; value: string; onEdit?: () => void }) {
  const t = useT();
  return (
    <View style={styles.row}>
      <View style={styles.flex} accessible accessibilityLabel={`${label}: ${value}`}>
        <AppText variant="caption" color="textMuted">
          {label}
        </AppText>
        <AppText>{value}</AppText>
      </View>
      {onEdit ? <Button label={t('report.review.edit')} variant="ghost" compact onPress={onEdit} accessibilityLabel={`${t('report.review.edit')}: ${label}`} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  flex: { flex: 1, gap: 2 },
});
