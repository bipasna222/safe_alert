import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StatusBar, StyleSheet, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/api';
import { queryKeys } from '@/app/queryClient';
import { AppText, Button, Icon, callNumber } from '@/components';
import { PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { keyOr, useI18n } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { MAX_CONTENT_WIDTH, radius, spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { categoryLabelKey } from '../reports/categories';
import { useMarkRead } from '../notifications/useNotifications';
import { topicContent, topicForHazard } from './safetyContent';
import { tipText } from './SafetyScreen';

type Props = NativeStackScreenProps<RootStackParamList, 'EmergencyWarning'>;

/**
 * Full-screen warning for critical alerts (and for "you are inside an approved danger zone").
 * The only screen that uses alarming colours. Short, numbered actions; one-tap dialling.
 */
export function EmergencyWarningScreen({ navigation, route }: Props) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  const { notificationId, zoneId, title, body, audience, hazardType } = route.params;
  const markRead = useMarkRead();

  const zone = useQuery({ queryKey: zoneId ? queryKeys.zone(zoneId) : ['zones', 'none'], queryFn: () => api.zones.get(zoneId!), enabled: Boolean(zoneId), retry: 1 });

  const hazard = zone.data?.hazardType ?? hazardType;
  const topic = topicContent(topicForHazard(hazard));
  const heading = title ?? zone.data?.title ?? t('warning.title');

  useEffect(() => {
    Vibration.vibrate([0, 400, 200, 400]);
    AccessibilityInfo.announceForAccessibility(`${t('warning.title')}. ${heading}`);
    if (notificationId) markRead.mutate(notificationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened warning
  }, [notificationId]);

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.emergency }]} testID="emergency-warning-screen">
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.column}>
          <View style={styles.header} accessible accessibilityRole="header" accessibilityLabel={`${t('warning.title')}. ${heading}`}>
            <Icon name="warning" size={56} color={colors.onEmergency} />
            <AppText variant="label" style={styles.light}>
              {t('warning.title').toUpperCase()}
            </AppText>
            <AppText variant="display" style={styles.light} testID="warning-heading">
              {heading}
            </AppText>
          </View>

          {body ? (
            <AppText variant="heading" style={styles.light}>
              {body}
            </AppText>
          ) : null}
          {audience === 'inside_zone' || audience === 'outside_zone' ? (
            <View style={styles.pill}>
              <Icon name={audience === 'inside_zone' ? 'locate' : 'information-circle'} size={18} color={colors.emergency} />
              <AppText variant="bodyStrong" style={{ color: colors.emergency }}>
                {t(audience === 'inside_zone' ? 'warning.inside' : 'warning.outside')}
              </AppText>
            </View>
          ) : null}

          {zone.isFetching && !zone.data ? (
            <View style={styles.row}>
              <ActivityIndicator color={colors.onEmergency} />
              <AppText style={styles.light}>{t('warning.loading')}</AppText>
            </View>
          ) : zone.data ? (
            <View style={[styles.box, styles.gap]}>
              <AppText style={styles.light}>
                {t('warning.hazard')}: {t(categoryLabelKey('disaster', zone.data.hazardType))}
              </AppText>
              <AppText style={styles.light}>
                {t('warning.severity')}: {t(keyOr(`zoneSeverity.${zone.data.severity}`, 'severity.unknown'))}
              </AppText>
              <AppText style={styles.light}>{t('warning.until', { date: formatDateTime(zone.data.validUntil, language) })}</AppText>
              {zone.data.description ? <AppText style={styles.light}>{zone.data.description}</AppText> : null}
            </View>
          ) : zone.isError ? (
            <AppText style={styles.light}>{t('warning.zoneUnavailable')}</AppText>
          ) : null}

          <Button
            label={t('common.call', { number: PRIMARY_EMERGENCY_NUMBER })}
            icon="call"
            variant="secondary"
            onPress={() => void callNumber(PRIMARY_EMERGENCY_NUMBER, t)}
            testID="warning-call"
          />

          <View style={[styles.box, styles.gap]}>
            <AppText variant="heading" style={styles.light}>
              {t('warning.steps')}
            </AppText>
            <AppText style={styles.light}>{t('warning.stayCalm')}</AppText>
            {topic.tips.map((tip, index) => (
              <View key={tip} style={styles.tip}>
                <AppText variant="bodyStrong" style={styles.light}>
                  {index + 1}.
                </AppText>
                <AppText style={[styles.light, styles.flex]}>{tipText(t, tip)}</AppText>
              </View>
            ))}
            <AppText variant="caption" style={styles.light}>
              {t('warning.officialNote')}
            </AppText>
          </View>

          <Button
            label={t('warning.moreAdvice')}
            variant="secondary"
            icon="book"
            onPress={() => navigation.navigate('Main', { screen: 'Safety', params: { topic: topic.id } })}
          />
          <Button label={t('warning.acknowledge')} variant="secondary" onPress={() => navigation.goBack()} testID="warning-ack" />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.lg, flexGrow: 1 },
  column: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center', gap: spacing.lg },
  header: { gap: spacing.sm, alignItems: 'flex-start' },
  light: { color: '#FFFFFF' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', backgroundColor: '#FFFFFF', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.6)', borderRadius: radius.md, padding: spacing.md },
  gap: { gap: spacing.sm },
  tip: { flexDirection: 'row', gap: spacing.sm },
});
