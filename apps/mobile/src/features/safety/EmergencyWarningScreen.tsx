import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, ScrollView, StatusBar, StyleSheet, Vibration, View } from 'react-native';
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
import { prefs } from '@/utils/storage';
import { seenKeyFor } from '../alerts/activeAlertCheck';
import { startAlertTone, stopAlertTone } from '../alerts/alertTone';
import { pickText, presentationFor, shouldSound, type Presentation } from '../alerts/presentation';
import { topicContent, topicForHazard } from './safetyContent';
import { tipText } from './SafetyScreen';

type Props = NativeStackScreenProps<RootStackParamList, 'EmergencyWarning'>;

/** How often an open alert is re-checked for an update or the all-clear. */
const REFRESH_MS = 60_000;

/**
 * The alert screen.
 *
 * For an official alert (`alertId`) it shows the CURRENT state from the server — the latest
 * wording, the affected area, the official instructions — and changes as the alert changes:
 * an update replaces the text, a cancellation turns it into an all-clear, expiry says so.
 *
 * Only people inside the affected area see the alarming full-screen style (and, for a critical
 * alert, hear the in-app tone while this screen is open). People outside see the same facts
 * calmly. Short, numbered actions; one-tap dialling in every state.
 */
export function EmergencyWarningScreen({ navigation, route }: Props) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  const { alertId, tier, deliveryId, notificationId, zoneId: zoneParam, title, body, audience, hazardType } = route.params;
  const markRead = useMarkRead();

  const alert = useQuery({
    queryKey: alertId ? queryKeys.alert(alertId) : ['alerts', 'none'],
    queryFn: () => api.alerts.get(alertId!),
    enabled: Boolean(alertId),
    refetchInterval: REFRESH_MS,
    retry: 1,
  });
  const zoneId = alert.data?.zone.id ?? zoneParam;
  const zone = useQuery({
    queryKey: zoneId ? queryKeys.zone(zoneId) : ['zones', 'none'],
    queryFn: () => api.zones.get(zoneId!),
    // An official alert already names its zone; the zone outline call is only needed otherwise.
    enabled: Boolean(zoneId) && !alertId,
    retry: 1,
  });

  const presentation: Presentation = presentationFor({ alert: alert.data, audience, tier });
  const hazard = alert.data?.zone.hazardType ?? zone.data?.hazardType ?? hazardType;
  const topic = topicContent(topicForHazard(hazard));
  const heading =
    (presentation === 'all_clear' ? pickText(alert.data?.cancellation?.title, language) : undefined) ??
    pickText(alert.data?.title, language) ??
    title ??
    alert.data?.zone.title ??
    zone.data?.title ??
    t('warning.title');
  const text =
    (presentation === 'all_clear' ? pickText(alert.data?.cancellation?.body, language) : undefined) ?? pickText(alert.data?.body, language) ?? body;
  const instructions = presentation === 'all_clear' ? undefined : pickText(alert.data?.instructions, language);
  const area = pickText(alert.data?.areaName, language);
  const label = t(`warning.label.${presentation}`);

  // Shown in full: the resume check will not take over for this version again.
  const shownKey = presentation === 'emergency' && alert.data ? seenKeyFor(alert.data) : null;
  useEffect(() => {
    if (shownKey) void prefs.markAlertSeen(shownKey);
  }, [shownKey]);

  // Sound: critical alerts for people inside, only while shown in the foreground.
  const [sounding, setSounding] = useState(false);
  const silenced = useRef(false);
  const wantsSound = shouldSound(presentation, tier);
  useEffect(() => {
    if (!wantsSound || silenced.current) return;
    if (AppState.currentState !== 'active') return;
    void startAlertTone();
    setSounding(true);
    return () => {
      stopAlertTone();
      setSounding(false);
    };
  }, [wantsSound]);
  const stopSound = () => {
    silenced.current = true;
    stopAlertTone();
    setSounding(false);
  };

  useEffect(() => {
    if (presentation === 'emergency' && !wantsSound) Vibration.vibrate([0, 400, 200, 400]);
    AccessibilityInfo.announceForAccessibility(`${label}. ${heading}`);
    if (notificationId) markRead.mutate(notificationId);
    if (deliveryId) void api.notifications.receipt(deliveryId, 'opened').catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened alert
  }, [notificationId, alertId]);

  const palette = {
    emergency: { bg: colors.emergency, fg: colors.onEmergency, pillBg: '#FFFFFF', pillFg: colors.emergency, border: 'rgba(255,255,255,0.6)' },
    informational: { bg: colors.background, fg: colors.text, pillBg: colors.infoSoft, pillFg: colors.onInfoSoft, border: colors.border },
    all_clear: { bg: colors.successSoft, fg: colors.onSuccessSoft, pillBg: colors.surface, pillFg: colors.onSuccessSoft, border: colors.border },
    expired: { bg: colors.surfaceMuted, fg: colors.text, pillBg: colors.surface, pillFg: colors.text, border: colors.border },
  }[presentation];
  const fg = { color: palette.fg };
  const icon = presentation === 'emergency' ? 'warning' : presentation === 'all_clear' ? 'checkmark-circle' : presentation === 'expired' ? 'time' : 'information-circle';

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: palette.bg }]} testID="emergency-warning-screen">
      <StatusBar barStyle={presentation === 'emergency' ? 'light-content' : 'default'} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.column} testID={`alert-presentation-${presentation}`}>
          <View style={styles.header} accessible accessibilityRole="header" accessibilityLabel={`${label}. ${heading}`}>
            <Icon name={icon} size={56} color={palette.fg} />
            <AppText variant="label" style={fg}>
              {label.toUpperCase()}
            </AppText>
            <AppText variant="display" style={fg} testID="warning-heading">
              {heading}
            </AppText>
          </View>

          {sounding ? <Button label={t('warning.stopSound')} icon="volume-mute" variant="secondary" onPress={stopSound} testID="warning-stop-sound" /> : null}

          {area ? (
            <View style={[styles.pill, { backgroundColor: palette.pillBg }]} testID="warning-area">
              <Icon name="location" size={18} color={palette.pillFg} />
              <AppText variant="bodyStrong" style={{ color: palette.pillFg }}>
                {t('warning.areaLabel', { area })}
              </AppText>
            </View>
          ) : null}

          {text ? (
            <AppText variant="heading" style={fg} testID="warning-body">
              {text}
            </AppText>
          ) : null}

          {(presentation === 'emergency' || presentation === 'informational') && (audience === 'inside_zone' || audience === 'outside_zone') ? (
            <View style={[styles.pill, { backgroundColor: palette.pillBg }]}>
              <Icon name={audience === 'inside_zone' ? 'locate' : 'information-circle'} size={18} color={palette.pillFg} />
              <AppText variant="bodyStrong" style={{ color: palette.pillFg }}>
                {t(audience === 'inside_zone' ? 'warning.inside' : 'warning.outside')}
              </AppText>
            </View>
          ) : null}

          {instructions ? (
            <View style={[styles.box, styles.gap, { borderColor: palette.border }]} testID="warning-instructions">
              <AppText variant="heading" style={fg}>
                {t('warning.officialInstructions')}
              </AppText>
              <AppText style={fg}>{instructions}</AppText>
            </View>
          ) : null}

          {alert.isFetching && !alert.data && alertId ? (
            <View style={styles.row}>
              <ActivityIndicator color={palette.fg} />
              <AppText style={fg}>{t('warning.loading')}</AppText>
            </View>
          ) : alert.data ? (
            <View style={[styles.box, styles.gap, { borderColor: palette.border }]}>
              <AppText style={fg}>
                {t('warning.hazard')}: {t(categoryLabelKey('disaster', alert.data.zone.hazardType))}
              </AppText>
              <AppText style={fg}>
                {t('warning.severity')}: {t(keyOr(`zoneSeverity.${alert.data.zone.severity}`, 'severity.unknown'))}
              </AppText>
              {alert.data.updates.length > 0 ? (
                <AppText style={fg} testID="warning-updated">
                  {t('warning.updatedAt', { date: formatDateTime(alert.data.updatedAt, language) })}
                </AppText>
              ) : null}
              <AppText style={fg}>
                {presentation === 'expired'
                  ? t('warning.endedAt', { date: formatDateTime(alert.data.expiresAt, language) })
                  : presentation === 'all_clear' && alert.data.cancellation
                    ? t('warning.clearedAt', { date: formatDateTime(alert.data.cancellation.at, language) })
                    : t('warning.until', { date: formatDateTime(alert.data.expiresAt, language) })}
              </AppText>
            </View>
          ) : alert.isError ? (
            <AppText style={fg}>{t('warning.alertUnavailable')}</AppText>
          ) : zone.isFetching && !zone.data ? (
            <View style={styles.row}>
              <ActivityIndicator color={palette.fg} />
              <AppText style={fg}>{t('warning.loading')}</AppText>
            </View>
          ) : zone.data ? (
            <View style={[styles.box, styles.gap, { borderColor: palette.border }]}>
              <AppText style={fg}>
                {t('warning.hazard')}: {t(categoryLabelKey('disaster', zone.data.hazardType))}
              </AppText>
              <AppText style={fg}>
                {t('warning.severity')}: {t(keyOr(`zoneSeverity.${zone.data.severity}`, 'severity.unknown'))}
              </AppText>
              <AppText style={fg}>{t('warning.until', { date: formatDateTime(zone.data.validUntil, language) })}</AppText>
              {zone.data.description ? <AppText style={fg}>{zone.data.description}</AppText> : null}
            </View>
          ) : zone.isError ? (
            <AppText style={fg}>{t('warning.zoneUnavailable')}</AppText>
          ) : null}

          <Button
            label={t('common.call', { number: PRIMARY_EMERGENCY_NUMBER })}
            icon="call"
            variant={presentation === 'emergency' ? 'secondary' : 'primary'}
            onPress={() => void callNumber(PRIMARY_EMERGENCY_NUMBER, t)}
            testID="warning-call"
          />

          {presentation === 'emergency' || presentation === 'informational' ? (
            <View style={[styles.box, styles.gap, { borderColor: palette.border }]}>
              <AppText variant="heading" style={fg}>
                {t(presentation === 'emergency' ? 'warning.steps' : 'warning.ifThere')}
              </AppText>
              {presentation === 'emergency' ? <AppText style={fg}>{t('warning.stayCalm')}</AppText> : null}
              {topic.tips.map((tip, index) => (
                <View key={tip} style={styles.tip}>
                  <AppText variant="bodyStrong" style={fg}>
                    {index + 1}.
                  </AppText>
                  <AppText style={[fg, styles.flex]}>{tipText(t, tip)}</AppText>
                </View>
              ))}
              <AppText variant="caption" style={fg}>
                {t('warning.officialNote')}
              </AppText>
            </View>
          ) : null}

          <Button
            label={t('warning.moreAdvice')}
            variant="secondary"
            icon="book"
            onPress={() => {
              stopSound();
              navigation.navigate('Main', { screen: 'Safety', params: { topic: topic.id } });
            }}
          />
          <Button
            label={t(presentation === 'emergency' ? 'warning.acknowledge' : 'common.close')}
            variant="secondary"
            onPress={() => {
              stopSound();
              navigation.goBack();
            }}
            testID="warning-ack"
          />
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
  pill: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.pill, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: { borderWidth: 1.5, borderRadius: radius.md, padding: spacing.md },
  gap: { gap: spacing.sm },
  tip: { flexDirection: 'row', gap: spacing.sm },
});
