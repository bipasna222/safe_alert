import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Icon, type IconName } from '@/components';
import { IncidentMapPicker } from '@/components/map/IncidentMapPicker';
import { ReporterDot, IncidentPin } from '@/components/map/markers';
import { useT } from '@/i18n';
import type { ReportFlowParamList } from '@/navigation/types';
import { MAX_CONTENT_WIDTH, MIN_TOUCH, radius, spacing, useTheme } from '@/theme';
import { KATHMANDU, offsetMeters, type LatLng } from '@/utils/geo';
import { useDeviceFix } from '../../location/useLocation';
import { useReportFlow } from '../ReportFlowProvider';

type Props = NativeStackScreenProps<ReportFlowParamList, 'Picker'>;

/** Each nudge moves the pin this far: fine enough to land on the right side of a road. */
const NUDGE_METERS = 15;

/** Manual correction of the incident location. The reporter's own position stays visible as a separate blue dot. */
export function PickerScreen({ navigation }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const { draft, dispatch } = useReportFlow();
  const { locate } = useDeviceFix();
  const initial = useMemo<LatLng>(() => draft.incident ?? draft.reporterFix ?? KATHMANDU, [draft.incident, draft.reporterFix]);
  const [center, setCenter] = useState<LatLng>(initial);
  const [target, setTarget] = useState<{ point: LatLng; seq: number } | null>(null);
  const [locating, setLocating] = useState(false);

  const moveTo = (point: LatLng) => {
    setCenter(point);
    setTarget((current) => ({ point, seq: (current?.seq ?? 0) + 1 }));
  };

  const goToMe = async () => {
    setLocating(true);
    const fix = (await locate()) ?? draft.reporterFix;
    setLocating(false);
    if (!fix) return;
    dispatch({ type: 'setReporterFix', fix });
    moveTo(fix);
  };

  const confirm = () => {
    dispatch({ type: 'setIncidentFromMap', point: center });
    navigation.goBack();
  };

  const nudges: { icon: IconName; label: string; north: number; east: number }[] = [
    { icon: 'arrow-up', label: t('report.picker.north'), north: NUDGE_METERS, east: 0 },
    { icon: 'arrow-down', label: t('report.picker.south'), north: -NUDGE_METERS, east: 0 },
    { icon: 'arrow-back', label: t('report.picker.west'), north: 0, east: -NUDGE_METERS },
    { icon: 'arrow-forward', label: t('report.picker.east'), north: 0, east: NUDGE_METERS },
  ];

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.flex, { backgroundColor: colors.background }]} testID="picker-screen">
      <View style={[styles.instruction, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <AppText variant="bodyStrong">{t('report.picker.instruction')}</AppText>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <ReporterDot />
            <AppText variant="caption" color="textMuted">
              {t('report.picker.legendMine')}
            </AppText>
          </View>
          <View style={styles.legendItem}>
            <IncidentPin size={22} />
            <AppText variant="caption" color="textMuted">
              {t('report.picker.legendIncident')}
            </AppText>
          </View>
        </View>
      </View>

      <IncidentMapPicker
        initial={initial}
        reporter={draft.reporterFix}
        onChange={setCenter}
        target={target}
        zoom={draft.incident || draft.reporterFix ? 'street' : 'city'}
      />

      <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.panelColumn}>
          <View style={styles.nudgeRow}>
            <AppText variant="label" color="textMuted" style={styles.flex}>
              {t('report.picker.nudge')}
            </AppText>
            {nudges.map((nudge) => (
              <Pressable
                key={nudge.icon}
                onPress={() => moveTo(offsetMeters(center, nudge.north, nudge.east))}
                accessibilityRole="button"
                accessibilityLabel={nudge.label}
                style={({ pressed }) => [styles.nudge, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}
              >
                <Icon name={nudge.icon} color={colors.text} />
              </Pressable>
            ))}
          </View>
          <Button label={t('report.picker.myPosition')} icon="locate" variant="secondary" onPress={() => void goToMe()} loading={locating} testID="picker-my-position" />
          <Button label={t('report.picker.confirm')} icon="checkmark" onPress={confirm} testID="picker-confirm" />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  instruction: { padding: spacing.md, gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  panel: { borderTopWidth: StyleSheet.hairlineWidth, padding: spacing.md },
  panelColumn: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center', gap: spacing.sm },
  nudgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  nudge: { width: MIN_TOUCH, height: MIN_TOUCH, borderRadius: radius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
