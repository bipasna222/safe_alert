import { Alert, Linking, StyleSheet, View } from 'react-native';
import { EMERGENCY_NUMBERS, PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { useT, type Translate } from '@/i18n';
import { radius, spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon } from './Icon';

/** Opens the phone dialler. On devices without telephony (tablets) the number is shown instead. */
export async function callNumber(number: string, t: Translate): Promise<void> {
  const url = `tel:${number}`;
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert(t('common.call', { number }), t('errors.lifeThreatening', { number }));
  }
}

/** "In immediate danger? Call 100" — shown before and after reporting (SRS FR-CIT-015). */
export function EmergencyCallCard({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View style={[styles.card, { backgroundColor: colors.dangerSoft }]} testID="emergency-call-card">
      <View style={styles.row}>
        <Icon name="call" color={colors.onDangerSoft} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong" color="onDangerSoft">
            {t('home.emergency.title')}
          </AppText>
          {!compact ? (
            <AppText variant="caption" color="onDangerSoft">
              {t('home.emergency.body')}
            </AppText>
          ) : null}
        </View>
      </View>
      <Button
        label={t('common.call', { number: PRIMARY_EMERGENCY_NUMBER })}
        accessibilityLabel={t('common.callAccessibility', { label: t('safety.number.police'), number: PRIMARY_EMERGENCY_NUMBER })}
        icon="call"
        variant="danger"
        onPress={() => void callNumber(PRIMARY_EMERGENCY_NUMBER, t)}
        compact
      />
    </View>
  );
}

/** All national numbers as large dial buttons. */
export function EmergencyNumbers() {
  const t = useT();
  return (
    <View style={styles.numbers}>
      {EMERGENCY_NUMBERS.map((entry) => {
        const label = t(`safety.number.${entry.id}`);
        return (
          <Button
            key={entry.id}
            testID={`dial-${entry.id}`}
            label={`${label} · ${entry.number}`}
            accessibilityLabel={t('common.callAccessibility', { label, number: entry.number })}
            icon="call"
            variant={entry.id === 'police' ? 'danger' : 'secondary'}
            onPress={() => void callNumber(entry.number, t)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: spacing.md, gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  flex: { flex: 1, gap: 2 },
  numbers: { gap: spacing.sm },
});
