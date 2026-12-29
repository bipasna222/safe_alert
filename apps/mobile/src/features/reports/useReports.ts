import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type DisasterReport, type Page, type PoliceReport, type Report, type ReportKind } from '@/api';
import { queryKeys } from '@/app/queryClient';
import type { SubmitBody } from './draft';
import { mergeReportSources } from './merge';
import { isTerminal } from './status';

export type ReportFilter = 'all' | ReportKind;

function useReportPages<K extends ReportKind>(kind: K, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.reportList(kind),
    queryFn: ({ pageParam }): Promise<Page<K extends 'disaster' ? DisasterReport : PoliceReport>> =>
      (kind === 'disaster' ? api.reports.listDisaster({ ...(pageParam ? { cursor: pageParam } : {}) }) : api.reports.listPolice({ ...(pageParam ? { cursor: pageParam } : {}) })) as never,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.meta.hasMore && last.meta.nextCursor ? last.meta.nextCursor : undefined),
    enabled,
  });
}

/** "My reports" for one kind or both, newest first, with load-more and refresh. */
export function useMyReports(filter: ReportFilter) {
  const disaster = useReportPages('disaster', filter !== 'police');
  const police = useReportPages('police', filter !== 'disaster');

  const disasterItems = useMemo(() => disaster.data?.pages.flatMap((page) => page.items) ?? [], [disaster.data]);
  const policeItems = useMemo(() => police.data?.pages.flatMap((page) => page.items) ?? [], [police.data]);

  const active = filter === 'all' ? [disaster, police] : filter === 'disaster' ? [disaster] : [police];

  const merged = useMemo(() => {
    if (filter === 'disaster') return { items: disasterItems as Report[], needs: disaster.hasNextPage ? (['disaster'] as const) : [], hasMore: disaster.hasNextPage };
    if (filter === 'police') return { items: policeItems as Report[], needs: police.hasNextPage ? (['police'] as const) : [], hasMore: police.hasNextPage };
    return mergeReportSources({ items: disasterItems, hasMore: disaster.hasNextPage }, { items: policeItems, hasMore: police.hasNextPage });
  }, [filter, disasterItems, policeItems, disaster.hasNextPage, police.hasNextPage]);

  const loadMore = () => {
    for (const kind of merged.needs) {
      const query = kind === 'disaster' ? disaster : police;
      if (!query.isFetchingNextPage) void query.fetchNextPage();
    }
  };

  return {
    items: merged.items,
    hasMore: merged.hasMore,
    loadMore,
    isLoading: active.some((query) => query.isPending),
    error: active.find((query) => query.isError && !query.data)?.error ?? null,
    /** Page fetch failed but earlier pages are shown. */
    loadMoreError: active.find((query) => query.isFetchNextPageError)?.error ?? null,
    isFetchingMore: active.some((query) => query.isFetchingNextPage),
    isRefreshing: active.some((query) => query.isRefetching && !query.isFetchingNextPage),
    refresh: () => Promise.all(active.map((query) => query.refetch())),
  };
}

const POLL_MS = 30_000;

/** One report with its timeline. Polls while it is still moving, so status changes show without a push. */
export function useReportDetail(kind: ReportKind, id: string) {
  return useQuery<Report>({
    queryKey: queryKeys.reportDetail(kind, id),
    queryFn: () => (kind === 'disaster' ? api.reports.getDisaster(id) : api.reports.getPolice(id)),
    refetchInterval: (query) => (query.state.data && isTerminal(kind, query.state.data.status) ? false : POLL_MS),
  });
}

export function useSubmitReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ submission, idempotencyKey }: { submission: SubmitBody; idempotencyKey: string }) =>
      submission.kind === 'disaster'
        ? api.reports.createDisaster(submission.body, idempotencyKey)
        : api.reports.createPolice(submission.body, idempotencyKey),
    onSuccess: ({ report }) => {
      queryClient.setQueryData(queryKeys.reportDetail(report.kind, report.id), report);
      void queryClient.invalidateQueries({ queryKey: queryKeys.reports });
    },
  });
}

export function useCancelReport(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.reports.cancelDisaster(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.reports }),
  });
}

export function useRespondToReport(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (message: string) => api.reports.respondDisaster(id, message),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.reports }),
  });
}
