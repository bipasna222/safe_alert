import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { errorMessageKey } from '@/api/errors';
import type { AppNotification } from '@/api';
import { AppText, Banner, Button, Card, EmptyState, ErrorState, Icon, LoadingState, Screen, type IconName } from '@/components';
import { keyOr, useI18n } from '@/i18n';
import type { RootStackParamList, TabParamList } from '@/navigation/types';
import { spacing, useTheme } from '@/theme';
import { formatDateTime } from '@/utils/date';
import { openAppSettings } from '../location/locationService';
import { usePush } from '../push/PushProvider';
import { destinationFor } from './routing';
import { useMarkAllRead, useMarkRead, useNotificationList } from './useNotifications';

type Props = CompositeScreenProps<BottomTabScreenProps<TabParamList, 'Alerts'>, NativeStackScreenProps<RootStackParamList>>;

const TYPE_ICON: Record<string, IconName> = {
  report_status: 'document-text',
  case_assigned: 'person',
  case_update: 'shield',
  alert_critical: 'warning',
  alert_advisory: 'alert-circle',
  alert_info: 'information-circle',
  alert_all_clear: 'checkmark-circle',
  system: 'notifications',
};

export function NotificationsScreen({ navigation }: Props) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const list = useNotificationList();
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const { permission, requestPermission } = usePush();
  const hasUnread = list.items.some((item) => !item.readAt);

  const open = (notification: AppNotification) => {
    if (!notification.readAt) markRead.mutate(notification.id);
    const destination = destinationFor(notification);
    if (destination) navigation.navigate(destination.name, destination.params as never);
  };

  const permissionBanner =
    permission === 'denied' || permission === 'undetermined' ? (
      <Banner
        testID="push-off-banner"
        tone="warning"
        icon="notifications-off"
        title={t('notifications.off.title')}
        message={t('notifications.off.body')}
        action={{ label: permission === 'denied' ? t('common.openSettings') : t('common.continue'), onPress: () => void (permission === 'denied' ? openAppSettings() : requestPermission()) }}
      />
    ) : permission === 'unavailable' ? (
      <Banner tone="neutral" message={t('notifications.notConfigured')} testID="push-unavailable-banner" />
    ) : null;

  if (list.isPending) return <Screen scroll={false}><LoadingState /></Screen>;
  // A failed *next page* keeps the loaded list on screen; only a failed first load replaces it.
  if (list.isError && !list.data) {
    return (
      <Screen scroll={false}>
        <ErrorState title={t('notifications.error.title')} error={list.error} onRetry={() => void list.refetch()} testID="notifications-error" />
      </Screen>
    );
  }

  return (
    <Screen scroll={false} testID="notifications-screen">
      <FlatList
        testID="notifications-list"
        data={list.items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.header}>
            {permissionBanner}
            {hasUnread ? (
              <Button label={t('notifications.markAll')} variant="ghost" icon="checkmark-done" compact onPress={() => markAll.mutate()} loading={markAll.isPending} testID="mark-all-read" />
            ) : null}
          </View>
        }
        ListEmptyComponent={<EmptyState icon="notifications-outline" title={t('notifications.empty.title')} body={t('notifications.empty.body')} testID="notifications-empty" />}
        renderItem={({ item }) => <NotificationRow item={item} onPress={() => open(item)} />}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage && !list.isFetchNextPageError) void list.fetchNextPage();
        }}
        onEndReachedThreshold={0.4}
        refreshControl={<RefreshControl refreshing={list.isRefetching && !list.isFetchingNextPage} onRefresh={() => void list.refetch()} tintColor={colors.primary} />}
        ListFooterComponent={
          list.isFetchingNextPage ? (
            <ActivityIndicator color={colors.primary} />
          ) : list.isFetchNextPageError ? (
            <Banner tone="warning" message={t(errorMessageKey(list.error))} action={{ label: t('common.retry'), onPress: () => void list.fetchNextPage() }} />
          ) : list.hasNextPage ? (
            <Button label={t('reports.loadMore')} variant="ghost" onPress={() => void list.fetchNextPage()} />
          ) : undefined
        }
      />
    </Screen>
  );
}

function NotificationRow({ item, onPress }: { item: AppNotification; onPress: () => void }) {
  const { t, language } = useI18n();
  const { colors } = useTheme();
  const unread = !item.readAt;
  const critical = item.priority === 'critical' || item.type === 'alert_critical';
  const typeLabel = t(keyOr(`notifications.type.${item.type}`, 'notifications.type.system'));
  const when = formatDateTime(item.createdAt, language);

  return (
    <Card
      testID={`notification-${item.id}`}
      onPress={onPress}
      accessibilityLabel={[unread ? t('notifications.unread') : null, typeLabel, item.title, item.body, when].filter(Boolean).join('. ')}
      style={critical ? { borderColor: colors.danger, borderWidth: 2 } : unread ? { borderColor: colors.primary, borderWidth: 1.5 } : null}
    >
      <View style={styles.row}>
        <Icon name={TYPE_ICON[item.type] ?? 'notifications'} color={critical ? colors.danger : colors.text} />
        <View style={styles.flex}>
          <AppText variant="caption" color={critical ? 'danger' : 'textMuted'}>
            {typeLabel} · {when}
          </AppText>
          <AppText variant={unread ? 'bodyStrong' : 'body'}>{item.title}</AppText>
          <AppText color="textMuted" numberOfLines={3}>
            {item.body}
          </AppText>
        </View>
        {unread ? <View style={[styles.dot, { backgroundColor: colors.primary }]} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, flexGrow: 1 },
  header: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  flex: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
