import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Share, StyleSheet, View } from 'react-native';
import { AppText, Banner, Button, Card, EmergencyCallCard, Icon, Screen } from '@/components';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { spacing, useTheme } from '@/theme';

type Props = NativeStackScreenProps<RootStackParamList, 'ReportSuccess'>;

/** Confirmation with the server-issued identifiers (case number for police cases, report id for both). */
export function ReportSuccessScreen({ navigation, route }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const { kind, id, caseNumber, replayed } = route.params;
  const primaryId = caseNumber ?? id;

  const share = () => {
    void Share.share({ message: caseNumber ? `${t('report.success.caseNumber')}: ${caseNumber}\n${t('report.success.idLabel')}: ${id}` : `${t('report.success.idLabel')}: ${id}` });
  };

  return (
    <Screen
      testID="report-success-screen"
      edges={['top', 'bottom', 'left', 'right']}
      footer={
        <>
          <Button label={t('report.success.track')} icon="list" onPress={() => navigation.replace('ReportDetail', { kind, id })} testID="success-track" />
          <Button label={t('report.success.home')} variant="secondary" onPress={() => navigation.navigate('Main', { screen: 'Home' })} testID="success-home" />
        </>
      }
    >
      <View style={styles.hero} accessible accessibilityRole="header" accessibilityLabel={`${t('report.success.title')}. ${t('report.success.subtitle')}`}>
        <View style={[styles.check, { backgroundColor: colors.successSoft }]}>
          <Icon name="checkmark-circle" size={64} color={colors.onSuccessSoft} />
        </View>
        <AppText variant="title" align="center">
          {t('report.success.title')}
        </AppText>
        <AppText color="textMuted" align="center">
          {t('report.success.subtitle')}
        </AppText>
      </View>

      {replayed ? <Banner tone="info" message={t('report.success.replayed')} /> : null}

      <Card testID="success-id-card">
        <AppText variant="label" color="textMuted">
          {caseNumber ? t('report.success.caseNumber') : t('report.success.idLabel')}
        </AppText>
        <AppText variant="title" selectable testID="success-primary-id" style={styles.mono}>
          {primaryId}
        </AppText>
        {caseNumber ? (
          <AppText variant="caption" color="textMuted" selectable testID="success-report-id">
            {t('report.success.idLabel')}: {id}
          </AppText>
        ) : null}
        <AppText variant="caption" color="textMuted">
          {t('report.success.keepId')}
        </AppText>
        <Button label={t('report.success.shareId')} icon="share-outline" variant="ghost" compact onPress={share} />
      </Card>

      <Card>
        <AppText variant="heading">{t('report.success.next.title')}</AppText>
        <AppText color="textMuted">{t(kind === 'disaster' ? 'report.success.next.disaster' : 'report.success.next.police')}</AppText>
      </Card>

      <EmergencyCallCard compact />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  check: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center' },
  mono: { fontVariant: ['tabular-nums'] },
});
