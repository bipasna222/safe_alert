import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { AppText, Button, Card, EmergencyCallCard, Icon, Screen } from '@/components';
import { useT } from '@/i18n';
import type { RootStackParamList, TabParamList } from '@/navigation/types';
import { spacing, useTheme } from '@/theme';
import { ReportListItem } from '../reports/ReportListItem';
import { useMyReports } from '../reports/useReports';
import { ZoneStatusCard } from './ZoneStatusCard';

type Props = CompositeScreenProps<BottomTabScreenProps<TabParamList, 'Home'>, NativeStackScreenProps<RootStackParamList>>;

export function HomeScreen({ navigation }: Props) {
  const t = useT();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const reports = useMyReports('all');
  const latest = reports.items[0];
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['zones'] }), reports.refresh()]).catch(() => undefined);
    setRefreshing(false);
  };

  return (
    <Screen testID="home-screen" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
      <View>
        <AppText variant="title">{t('home.greeting', { name: user?.displayName ?? '' }).trim()}</AppText>
        <AppText color="textMuted">{t('home.subtitle')}</AppText>
      </View>
      <ActionCard kind="disaster" icon="thunderstorm" title={t('home.disaster.title')} body={t('home.disaster.body')} onPress={() => navigation.navigate('ReportFlow', { kind: 'disaster' })} />
      <ActionCard kind="police" icon="shield" title={t('home.police.title')} body={t('home.police.body')} onPress={() => navigation.navigate('ReportFlow', { kind: 'police' })} />
      <EmergencyCallCard />
      <ZoneStatusCard />
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <AppText variant="heading">{t('home.recent.title')}</AppText>
          {latest ? <Button label={t('common.viewAll')} variant="ghost" compact onPress={() => navigation.navigate('Reports')} /> : null}
        </View>
        {latest ? (
          <ReportListItem report={latest} onPress={() => navigation.navigate('ReportDetail', { kind: latest.kind, id: latest.id })} />
        ) : !reports.isLoading ? (
          <AppText color="textMuted">{t('home.recent.none')}</AppText>
        ) : null}
      </View>
    </Screen>
  );
}

function ActionCard({ kind, icon, title, body, onPress }: { kind: 'disaster' | 'police'; icon: 'thunderstorm' | 'shield'; title: string; body: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Card testID={`home-report-${kind}`} onPress={onPress} accessibilityLabel={`${title}. ${body}`}>
      <View style={styles.actionRow}>
        <View style={[styles.actionIcon, { backgroundColor: kind === 'disaster' ? colors.warningSoft : colors.primarySoft }]}>
          <Icon name={icon} size={28} color={kind === 'disaster' ? colors.onWarningSoft : colors.onPrimarySoft} />
        </View>
        <View style={styles.flex}>
          <AppText variant="heading">{title}</AppText>
          <AppText color="textMuted">{body}</AppText>
        </View>
        <Icon name="chevron-forward" color={colors.textMuted} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  actionIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, gap: 2 },
  section: { gap: spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
