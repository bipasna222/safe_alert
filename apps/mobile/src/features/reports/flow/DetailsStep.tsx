import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SelfSeverity } from '@/api';
import { AppText, Banner, Button, Screen, SelectableCard, StepHeader, TextField, callNumber } from '@/components';
import { PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { LIMITS } from '@/config/limits';
import { translateMessage } from '@/hooks/useForm';
import { useT } from '@/i18n';
import type { ReportFlowParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { descriptionSchema } from '@/utils/validation';
import { pendingUploads } from '../draft';
import { useReportFlow } from '../ReportFlowProvider';
import { EvidenceSection } from './EvidenceSection';

type Props = NativeStackScreenProps<ReportFlowParamList, 'Details'>;

const SEVERITIES: readonly SelfSeverity[] = ['low', 'medium', 'high', 'life_threatening'];

export function DetailsStep({ navigation }: Props) {
  const t = useT();
  const { draft, dispatch } = useReportFlow();
  const [error, setError] = useState<string | undefined>();
  const [showPending, setShowPending] = useState(false);
  const pending = pendingUploads(draft);

  const next = () => {
    const result = descriptionSchema(draft.kind).safeParse(draft.description);
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }
    if (pending.length > 0) {
      setShowPending(true);
      return;
    }
    navigation.navigate('Review');
  };

  return (
    <Screen testID="report-details-step" footer={<Button label={t('common.next')} onPress={next} testID="details-next" />}>
      <StepHeader current={3} total={4} label={t('report.steps.details')} />
      <AppText variant="title">{t('report.details.heading')}</AppText>
      <TextField
        testID="report-description"
        label={t('report.details.description')}
        hint={t('report.details.descriptionHint')}
        value={draft.description}
        onChangeText={(description) => {
          setError(undefined);
          dispatch({ type: 'setDescription', description });
        }}
        error={translateMessage(t, error)}
        multiline
        maxLength={LIMITS.descriptionMax}
        showCounter
      />

      {draft.kind === 'disaster' ? (
        <View style={styles.group}>
          <AppText variant="heading">{t('report.details.severity')}</AppText>
          <AppText variant="caption" color="textMuted">
            {t('report.details.severityHint')}
          </AppText>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('report.details.severity')} style={styles.group}>
            {SEVERITIES.map((severity) => (
              <SelectableCard
                key={severity}
                testID={`severity-${severity}`}
                title={t(`severity.${severity}`)}
                selected={draft.severity === severity}
                // Tapping the chosen option again clears it: severity is optional.
                onPress={() => dispatch({ type: 'setSeverity', severity: draft.severity === severity ? null : severity })}
              />
            ))}
          </View>
          {draft.severity === 'life_threatening' ? (
            <Banner
              tone="danger"
              icon="call"
              message={t('errors.lifeThreatening', { number: PRIMARY_EMERGENCY_NUMBER })}
              action={{ label: t('common.call', { number: PRIMARY_EMERGENCY_NUMBER }), onPress: () => void callNumber(PRIMARY_EMERGENCY_NUMBER, t) }}
              testID="life-threatening-banner"
            />
          ) : null}
        </View>
      ) : null}

      <EvidenceSection />
      {showPending && pending.length > 0 ? <Banner tone="warning" message={t('report.details.uploadsPending')} testID="uploads-pending" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ group: { gap: spacing.sm } });
