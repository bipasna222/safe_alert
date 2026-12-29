import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { Alert, Image, Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { errorMessageKey, isApiError } from '@/api/errors';
import type { MediaItem, Report } from '@/api';
import { AppText, Banner, Button, Card, EmptyState, ErrorState, Icon, ListRow, LoadingState, Screen, TextField, useToast } from '@/components';
import { PointPreviewMap } from '@/components/map/PointPreviewMap';
import { LIMITS } from '@/config/limits';
import { translateMessage } from '@/hooks/useForm';
import { keyOr, useI18n } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { MIN_TOUCH, radius, spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { formatCoordinates } from '@/utils/geo';
import { respondSchema } from '@/utils/validation';
import { categoryLabelKey } from './categories';
import { sourceLabelKey } from './flow/LocationStep';
import { StatusTracker, Timeline } from './StatusTracker';
import { useCancelReport, useReportDetail, useRespondToReport } from './useReports';

type Props = NativeStackScreenProps<RootStackParamList, 'ReportDetail'>;

export function ReportDetailScreen({ route }: Props) {
  const { t } = useI18n();
  const { kind, id } = route.params;
  const query = useReportDetail(kind, id);

  if (query.isPending) return <Screen scroll={false}><LoadingState /></Screen>;
  if (query.isError) {
    if (isApiError(query.error) && query.error.status === 404) {
      return (
        <Screen scroll={false}>
          <EmptyState icon="document-outline" title={t('report.detail.notFound')} testID="report-not-found" />
        </Screen>
      );
    }
    return (
      <Screen scroll={false}>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} testID="report-detail-error" />
      </Screen>
    );
  }
  return <ReportDetailView report={query.data} refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />;
}

function ReportDetailView({ report, refreshing, onRefresh }: { report: Report; refreshing: boolean; onRefresh: () => void }) {
  const { t, language } = useI18n();
  const toast = useToast();
  const cancel = useCancelReport(report.id);
  const incident = { latitude: report.incidentLocation.coordinates[1], longitude: report.incidentLocation.coordinates[0] };

  const confirmCancel = () =>
    Alert.alert(t('report.detail.cancelTitle'), t('report.detail.cancelBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('report.detail.cancelConfirm'),
        style: 'destructive',
        onPress: () =>
          cancel.mutate(undefined, {
            onSuccess: () => toast.show(t('report.detail.cancelled'), { tone: 'success' }),
            onError: (error) => toast.show(t(errorMessageKey(error)), { tone: 'danger' }),
          }),
      },
    ]);

  return (
    <Screen testID="report-detail-screen" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      <View style={styles.gapSm}>
        <AppText variant="title">{t(categoryLabelKey(report.kind, report.category))}</AppText>
        <AppText color="textMuted">
          {t(report.kind === 'disaster' ? 'reports.kind.disaster' : 'reports.kind.police')}
          {report.kind === 'police' ? ` · ${t('reports.caseNumber', { number: report.caseNumber })}` : ''}
          {report.kind === 'police' && report.isSos ? ` · ${t('reports.sos')}` : ''}
        </AppText>
        <AppText variant="caption" color="textMuted" selectable>
          {t('report.success.idLabel')}: {report.id}
        </AppText>
      </View>

      <Card>
        <AppText variant="heading">{t('report.detail.status')}</AppText>
        <StatusTracker kind={report.kind} status={report.status} />
      </Card>

      {report.kind === 'disaster' && report.canRespond ? <RespondCard reportId={report.id} /> : null}

      <Card>
        <AppText variant="heading">{t('report.detail.updates')}</AppText>
        <Timeline entries={report.timeline ?? []} />
      </Card>

      <Card>
        <AppText variant="heading">{t('report.detail.about')}</AppText>
        <AppText selectable>{report.description}</AppText>
        <ListRow title={t('report.detail.sentOn')} value={formatDateTime(report.createdAt, language)} />
        {report.kind === 'disaster' && report.selfSeverity ? <ListRow title={t('report.review.severity')} value={t(keyOr(`severity.${report.selfSeverity}`, 'severity.unknown'))} /> : null}
      </Card>

      <Card>
        <AppText variant="heading">{t('report.detail.location')}</AppText>
        <PointPreviewMap incident={incident} label={`${t('report.detail.location')}: ${formatCoordinates(incident)}`} />
        <AppText selectable>{formatCoordinates(incident)}</AppText>
        {report.address ? <AppText>{report.address}</AppText> : null}
        <ListRow title={t('report.detail.locationSource')} value={t(sourceLabelKey(report.locationSource))} />
        {report.accuracyMeters != null && report.locationSource !== 'manual' ? (
          <ListRow title={t('report.detail.accuracy')} value={t('common.metres', { value: Math.round(report.accuracyMeters) })} />
        ) : null}
      </Card>

      {report.media.length > 0 ? (
        <Card>
          <AppText variant="heading">{t('report.detail.evidence')}</AppText>
          <View style={styles.media}>
            {report.media.map((item, index) => (
              <MediaTile key={item.publicId} item={item} index={index} />
            ))}
          </View>
        </Card>
      ) : null}

      {report.kind === 'disaster' && report.canCancel ? (
        <Button label={t('report.detail.cancel')} variant="secondary" icon="close-circle-outline" onPress={confirmCancel} loading={cancel.isPending} testID="report-cancel" />
      ) : null}
      <AppText variant="caption" color="textMuted" align="center">
        {t('report.detail.privacyNote')}
      </AppText>
    </Screen>
  );
}

function RespondCard({ reportId }: { reportId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const respond = useRespondToReport(reportId);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | undefined>();

  const send = () => {
    const result = respondSchema.safeParse({ message });
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }
    respond.mutate(result.data.message, {
      onSuccess: () => {
        setMessage('');
        toast.show(t('report.detail.respond.sent'), { tone: 'success' });
      },
    });
  };

  return (
    <Card testID="respond-card">
      <Banner tone="warning" icon="help-circle" message={t('report.detail.respond.title')} />
      {respond.isError ? <Banner tone="danger" message={t(errorMessageKey(respond.error))} /> : null}
      <TextField
        testID="respond-message"
        label={t('report.detail.respond.hint')}
        value={message}
        onChangeText={(value) => {
          setMessage(value);
          setError(undefined);
        }}
        error={translateMessage(t, error)}
        multiline
        maxLength={LIMITS.respondMax}
        showCounter
      />
      <Button label={t('report.detail.respond.submit')} icon="send" onPress={send} loading={respond.isPending} testID="respond-submit" />
    </Card>
  );
}

function MediaTile({ item, index }: { item: MediaItem; index: number }) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const kindLabel = t(item.kind === 'image' ? 'report.detail.kindImage' : item.kind === 'video' ? 'report.detail.kindVideo' : 'report.detail.kindAudio');
  const label = `${t('report.detail.openFile', { kind: kindLabel })} ${index + 1}`;
  // Only Cloudinary HTTPS URLs are accepted by the backend; never open anything else.
  const safe = /^https:\/\/res\.cloudinary\.com\//.test(item.secureUrl);
  return (
    <Pressable
      onPress={() => (safe ? void Linking.openURL(item.secureUrl) : undefined)}
      disabled={!safe}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.tile, { backgroundColor: colors.surfaceMuted }]}
    >
      {item.kind === 'image' && safe ? (
        <Image source={{ uri: item.secureUrl }} style={styles.tileImage} accessible={false} />
      ) : (
        <Icon name={item.kind === 'video' ? 'videocam' : item.kind === 'audio' ? 'mic' : 'document'} size={28} color={colors.text} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  gapSm: { gap: spacing.xs },
  media: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { width: 88, height: 88, minWidth: MIN_TOUCH, borderRadius: radius.sm, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  tileImage: { width: '100%', height: '100%' },
});
