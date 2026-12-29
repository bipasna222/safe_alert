import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { queryKeys } from '@/app/queryClient';
import { AppText, Banner, Card, EmergencyNumbers, Icon, Screen } from '@/components';
import { EMERGENCY_NUMBERS } from '@/config/emergency';
import { keyOr, useI18n, type Translate } from '@/i18n';
import type { RootStackParamList, SafetyTopic, TabParamList } from '@/navigation/types';
import { MIN_TOUCH, spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { categoryLabelKey } from '../reports/categories';
import { SAFETY_TOPICS, type SafetyTopicContent } from './safetyContent';

type Props = CompositeScreenProps<BottomTabScreenProps<TabParamList, 'Safety'>, NativeStackScreenProps<RootStackParamList>>;

const numberOf = (id: 'police' | 'fire' | 'ambulance') => EMERGENCY_NUMBERS.find((entry) => entry.id === id)?.number ?? '';

/** Tip text may mention emergency numbers; they are filled from one config. */
export const tipText = (t: Translate, key: Parameters<Translate>[0]) =>
  t(key, { police: numberOf('police'), fire: numberOf('fire'), ambulance: numberOf('ambulance') });

export function SafetyScreen({ route, navigation }: Props) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  const requested = route.params?.topic;
  const [open, setOpen] = useState<SafetyTopic | null>(requested ?? null);
  // Opening the tab with a topic (e.g. from a warning) expands that topic.
  const [lastRequested, setLastRequested] = useState(requested);
  if (requested !== lastRequested) {
    setLastRequested(requested);
    if (requested) setOpen(requested);
  }

  const zones = useQuery({ queryKey: queryKeys.zonesActive, queryFn: () => api.zones.active({ limit: 20 }) });

  return (
    <Screen testID="safety-screen">
      <AppText variant="title">{t('safety.title')}</AppText>

      <Card>
        <AppText variant="heading">{t('safety.numbers')}</AppText>
        <AppText variant="caption" color="textMuted">
          {t('safety.numbersNote')}
        </AppText>
        <EmergencyNumbers />
      </Card>

      <Card testID="active-zones">
        <AppText variant="heading">{t('safety.zones.title')}</AppText>
        {zones.isPending ? (
          <ActivityIndicator color={colors.primary} />
        ) : zones.isError ? (
          <Banner tone="warning" message={t('safety.zones.error')} action={{ label: t('common.retry'), onPress: () => void zones.refetch() }} />
        ) : zones.data.items.length === 0 ? (
          <AppText color="textMuted" testID="zones-empty">
            {t('safety.zones.empty')}
          </AppText>
        ) : (
          zones.data.items.map((zone) => (
            <Pressable
              key={zone.id}
              onPress={() => navigation.navigate('EmergencyWarning', { zoneId: zone.id, title: zone.title, hazardType: zone.hazardType, audience: 'not_applicable' })}
              accessibilityRole="button"
              style={[styles.zone, { borderColor: colors.border }]}
            >
              <Icon name="warning" color={colors.danger} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{zone.title}</AppText>
                <AppText variant="caption" color="textMuted">
                  {t(categoryLabelKey('disaster', zone.hazardType))} · {t(keyOr(`zoneSeverity.${zone.severity}`, 'severity.unknown'))} · {t('safety.zones.until', { date: formatDateTime(zone.validUntil, language) })}
                </AppText>
              </View>
              <Icon name="chevron-forward" color={colors.textMuted} />
            </Pressable>
          ))
        )}
        <AppText variant="caption" color="textMuted">
          {t('safety.zones.note')}
        </AppText>
      </Card>

      <AppText variant="heading">{t('safety.guidance')}</AppText>
      {SAFETY_TOPICS.map((topic) => (
        <TopicSection key={topic.id} topic={topic} expanded={open === topic.id} onToggle={() => setOpen(open === topic.id ? null : topic.id)} />
      ))}
      <AppText variant="caption" color="textMuted">
        {t('safety.generalNote')}
      </AppText>
    </Screen>
  );
}

export function TipList({ topic }: { topic: SafetyTopicContent }) {
  const { t } = useI18n();
  const { colors } = useTheme();
  return (
    <View style={styles.tips} accessibilityRole="list">
      {topic.tips.map((tip, index) => (
        <View key={tip} style={styles.tip}>
          <View style={[styles.number, { backgroundColor: colors.primarySoft }]}>
            <AppText variant="label" color="onPrimarySoft">
              {index + 1}
            </AppText>
          </View>
          <AppText style={styles.flex}>{tipText(t, tip)}</AppText>
        </View>
      ))}
    </View>
  );
}

function TopicSection({ topic, expanded, onToggle }: { topic: SafetyTopicContent; expanded: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const { colors } = useTheme();
  return (
    <Card testID={`safety-topic-${topic.id}`}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded }} style={styles.topicHeader}>
        <Icon name={topic.icon} color={colors.text} />
        <AppText variant="bodyStrong" style={styles.flex}>
          {t(topic.titleKey)}
        </AppText>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.textMuted} />
      </Pressable>
      {expanded ? <TipList topic={topic} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  zone: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: MIN_TOUCH },
  topicHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: MIN_TOUCH },
  tips: { gap: spacing.md, marginTop: spacing.sm },
  tip: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  number: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
