import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { AppText, Banner, Button, Card, Icon, Screen, StepHeader, TextField } from '@/components';
import { PointPreviewMap } from '@/components/map/PointPreviewMap';
import { LIMITS } from '@/config/limits';
import { useT, type Translate } from '@/i18n';
import type { ReportFlowParamList } from '@/navigation/types';
import { spacing, useTheme } from '@/theme';
import { distanceMeters, formatCoordinates, formatDistance, isNearNepal, isPoorAccuracy } from '@/utils/geo';
import { prefs } from '@/utils/storage';
import type { IncidentPoint } from '../draft';
import { openAppSettings, type DeviceFix } from '../../location/locationService';
import { useDeviceFix, useLocationPermission } from '../../location/useLocation';
import { useReportFlow } from '../ReportFlowProvider';

type Props = NativeStackScreenProps<ReportFlowParamList, 'Location'>;

export function sourceLabelKey(source: string) {
  return source === 'manual' ? 'report.location.sourceManual' : source === 'network' ? 'report.location.sourceNetwork' : 'report.location.sourceGps';
}

export function LocationStep({ navigation }: Props) {
  const t = useT();
  const { draft, dispatch } = useReportFlow();
  const { permission, request } = useLocationPermission();
  const { state, locate } = useDeviceFix();
  const [showRequired, setShowRequired] = useState(false);
  const granted = permission?.state === 'granted';

  // Find the reporter's position as soon as we are allowed to.
  useEffect(() => {
    if (granted && state.status === 'idle' && !draft.reporterFix) void locate();
  }, [granted, state.status, draft.reporterFix, locate]);

  useEffect(() => {
    if (state.status === 'ready') dispatch({ type: 'setReporterFix', fix: state.fix });
  }, [state, dispatch]);

  const askPermission = async () => {
    await prefs.setAskedLocation();
    const next = await request();
    if (next.state === 'granted') void locate();
  };

  const next = () => {
    if (!draft.incident) {
      setShowRequired(true);
      return;
    }
    navigation.navigate('Details');
  };

  const fix = draft.reporterFix;

  return (
    <Screen testID="report-location-step" footer={<Button label={t('common.next')} onPress={next} testID="location-next" />}>
      <StepHeader current={2} total={4} label={t('report.steps.location')} />
      <View>
        <AppText variant="title">{t('report.location.heading')}</AppText>
        <AppText color="textMuted">{t('report.location.explainer')}</AppText>
      </View>

      {/* 1. Where the reporter is */}
      <Card testID="reporter-panel">
        <View style={styles.titleRow}>
          <Icon name="person-circle" color="#1D70D6" />
          <AppText variant="heading">{t('report.location.yourPosition')}</AppText>
        </View>
        <ReporterStatus
          t={t}
          permission={permission}
          status={state.status}
          failure={state.status === 'error' ? state.reason : null}
          fix={fix}
          onAsk={() => void askPermission()}
          onRetry={() => void locate()}
        />
      </Card>

      {/* 2. Where the incident is */}
      <Card testID="incident-panel">
        <View style={styles.titleRow}>
          <IncidentIcon />
          <AppText variant="heading">{t('report.location.incident')}</AppText>
        </View>
        {draft.incident ? (
          <IncidentSummary t={t} incident={draft.incident} reporter={fix} />
        ) : (
          <AppText color="textMuted" testID="incident-not-set">
            {t('report.location.notSet')}
          </AppText>
        )}
        {fix && (!draft.incident || draft.incident.source === 'manual') ? (
          <Button
            testID="use-my-location"
            icon="locate"
            label={t('report.location.useMine')}
            onPress={() => {
              setShowRequired(false);
              dispatch({ type: 'useReporterFixAsIncident' });
            }}
          />
        ) : null}
        <Button
          testID="choose-on-map"
          icon="map"
          variant="secondary"
          label={draft.incident ? t('report.location.adjust') : t('report.location.chooseOnMap')}
          onPress={() => {
            setShowRequired(false);
            navigation.navigate('Picker');
          }}
        />
        {showRequired && !draft.incident ? <Banner tone="danger" message={t('report.location.required')} testID="location-required" /> : null}
      </Card>

      <TextField
        testID="incident-address"
        label={t('report.location.address')}
        optional
        hint={t('report.location.addressHint')}
        value={draft.address}
        onChangeText={(address) => dispatch({ type: 'setAddress', address })}
        maxLength={LIMITS.addressMax}
      />
      <AppText variant="caption" color="textMuted">
        {t('report.location.sharedNote')}
      </AppText>
    </Screen>
  );
}

function IncidentIcon() {
  const { colors } = useTheme();
  return <Icon name="location-sharp" color={colors.danger} />;
}

interface ReporterStatusProps {
  t: Translate;
  permission: ReturnType<typeof useLocationPermission>['permission'];
  status: string;
  failure: string | null;
  fix: DeviceFix | null;
  onAsk: () => void;
  onRetry: () => void;
}

/** Every state of "where am I": not asked, denied, blocked, GPS off, locating, failed, found. */
function ReporterStatus({ t, permission, status, failure, fix, onAsk, onRetry }: ReporterStatusProps) {
  const { colors } = useTheme();
  if (!permission) return <ActivityIndicator color={colors.primary} />;

  if (permission.state === 'undetermined') {
    return (
      <View style={styles.gap} testID="location-permission-prompt">
        <AppText>{t('location.permission.body')}</AppText>
        <AppText variant="caption" color="textMuted">
          {t('location.permission.manualNote')}
        </AppText>
        <Button label={t('location.permission.allow')} icon="location" onPress={onAsk} testID="allow-location" />
      </View>
    );
  }
  if (permission.state === 'denied') {
    return (
      <Banner
        testID="location-denied"
        tone="warning"
        title={t('location.denied.title')}
        message={t('location.denied.body')}
        action={{ label: t('location.permission.allow'), onPress: onAsk }}
      />
    );
  }
  if (permission.state === 'blocked') {
    return (
      <Banner
        testID="location-blocked"
        tone="warning"
        title={t('location.denied.title')}
        message={t('location.blocked.body')}
        action={{ label: t('common.openSettings'), onPress: () => void openAppSettings() }}
      />
    );
  }

  if (status === 'locating' && !fix) {
    return (
      <View style={styles.titleRow} testID="locating" accessible accessibilityLabel={t('location.fetching')}>
        <ActivityIndicator color={colors.primary} />
        <AppText color="textMuted">{t('location.fetching')}</AppText>
      </View>
    );
  }

  const failureBanner =
    failure === 'services_disabled' ? (
      <Banner tone="warning" title={t('location.services.title')} message={t('location.services.body')} action={{ label: t('location.refresh'), onPress: onRetry }} />
    ) : failure ? (
      <Banner tone="warning" message={t(failure === 'timeout' ? 'location.timeout' : 'location.failed')} action={{ label: t('location.refresh'), onPress: onRetry }} />
    ) : null;

  if (!fix) return failureBanner ?? <Button label={t('location.refresh')} variant="secondary" icon="refresh" onPress={onRetry} />;

  return (
    <View style={styles.gap} testID="reporter-fix">
      <AppText selectable>{formatCoordinates(fix)}</AppText>
      {fix.accuracyMeters != null ? (
        <AppText variant="caption" color="textMuted">
          {t('location.accuracy', { meters: Math.round(fix.accuracyMeters) })}
        </AppText>
      ) : null}
      {fix.source === 'network' ? (
        <Banner tone="warning" message={t('location.approximate')} testID="approximate-warning" />
      ) : isPoorAccuracy(fix.accuracyMeters) ? (
        <Banner tone="warning" message={t('location.accuracyPoor', { meters: Math.round(fix.accuracyMeters ?? 0) })} testID="poor-accuracy-warning" />
      ) : null}
      {failureBanner}
      <Button label={t('location.refresh')} variant="ghost" icon="refresh" compact onPress={onRetry} loading={status === 'locating'} />
    </View>
  );
}

function IncidentSummary({ t, incident, reporter }: { t: Translate; incident: IncidentPoint; reporter: DeviceFix | null }) {
  const distance = reporter ? distanceMeters(reporter, incident) : null;
  const showDistance = distance != null && distance >= 10;
  return (
    <View style={styles.gap} testID="incident-summary">
      <PointPreviewMap incident={incident} reporter={reporter} label={`${t('report.location.incident')}: ${formatCoordinates(incident)}`} />
      <AppText selectable>{formatCoordinates(incident)}</AppText>
      <AppText variant="caption" color="textMuted" testID="incident-source">
        {t(sourceLabelKey(incident.source))}
        {incident.source !== 'manual' && incident.accuracyMeters != null ? ` · ${t('location.accuracy', { meters: Math.round(incident.accuracyMeters) })}` : ''}
      </AppText>
      {showDistance ? (
        <AppText variant="caption" color="textMuted" testID="incident-distance">
          {t('report.location.distance', { distance: formatDistance(distance) })}
        </AppText>
      ) : null}
      {distance != null && distance > LIMITS.farFromReporterMeters ? <Banner tone="warning" message={t('report.location.far')} testID="far-warning" /> : null}
      {!isNearNepal(incident) ? <Banner tone="warning" message={t('report.location.outsideNepal')} testID="outside-nepal-warning" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  gap: { gap: spacing.sm },
});
