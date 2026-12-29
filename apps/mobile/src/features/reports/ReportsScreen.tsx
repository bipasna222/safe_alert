import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import type { Report } from '@/api';
import { Banner, Button, EmptyState, ErrorState, LoadingState, Screen, SegmentedControl } from '@/components';
import { useT } from '@/i18n';
import type { RootStackParamList, TabParamList } from '@/navigation/types';
import { spacing, useTheme } from '@/theme';
import { errorMessageKey } from '@/api/errors';
import { ReportListItem } from './ReportListItem';
import { useMyReports, type ReportFilter } from './useReports';

type Props = CompositeScreenProps<BottomTabScreenProps<TabParamList, 'Reports'>, NativeStackScreenProps<RootStackParamList>>;

export function ReportsScreen({ navigation }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const [filter, setFilter] = useState<ReportFilter>('all');
  const reports = useMyReports(filter);
  const firstFocus = useRef(true);

  // Coming back to the tab shows fresh statuses.
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void reports.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh only on focus changes
    }, []),
  );

  const header = (
    <View style={styles.header}>
      <SegmentedControl
        testID="reports-filter"
        accessibilityLabel={t('reports.title')}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t('reports.filter.all') },
          { value: 'disaster', label: t('reports.filter.disaster') },
          { value: 'police', label: t('reports.filter.police') },
        ]}
      />
    </View>
  );

  let body;
  if (reports.isLoading) {
    body = <LoadingState />;
  } else if (reports.error) {
    body = <ErrorState title={t('reports.error.title')} error={reports.error} onRetry={() => void reports.refresh()} testID="reports-error" />;
  } else if (reports.items.length === 0) {
    body =
      filter === 'all' ? (
        <EmptyState
          testID="reports-empty"
          icon="document-text-outline"
          title={t('reports.empty.title')}
          body={t('reports.empty.body')}
          action={{ label: t('reports.empty.cta'), onPress: () => navigation.navigate('Home') }}
        />
      ) : (
        <EmptyState testID="reports-empty" icon="file-tray-outline" title={t('reports.emptyFiltered.title')} body={t('reports.emptyFiltered.body')} />
      );
  }

  return (
    <Screen scroll={false} testID="reports-screen">
      {header}
      {body ?? (
        <FlatList<Report>
          testID="reports-list"
          data={reports.items}
          keyExtractor={(item) => `${item.kind}-${item.id}`}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => <ReportListItem report={item} onPress={() => navigation.navigate('ReportDetail', { kind: item.kind, id: item.id })} />}
          onEndReached={() => {
            if (reports.hasMore && !reports.isFetchingMore && !reports.loadMoreError) reports.loadMore();
          }}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={reports.isRefreshing} onRefresh={() => void reports.refresh()} tintColor={colors.primary} />}
          ListFooterComponent={
            <View style={styles.footer}>
              {reports.isFetchingMore ? (
                <ActivityIndicator color={colors.primary} />
              ) : reports.loadMoreError ? (
                <Banner tone="warning" message={t(errorMessageKey(reports.loadMoreError))} action={{ label: t('common.retry'), onPress: reports.loadMore }} />
              ) : reports.hasMore ? (
                // Screen-reader users cannot easily trigger "scroll to the end", so loading more is also a button.
                <Button label={t('reports.loadMore')} variant="ghost" onPress={reports.loadMore} testID="reports-load-more" />
              ) : null}
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  list: { padding: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  footer: { paddingVertical: spacing.md, minHeight: 48 },
});
