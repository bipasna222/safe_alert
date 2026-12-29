import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type AppNotification } from '@/api';
import { queryKeys } from '@/app/queryClient';
import { useAuth } from '@/auth/AuthProvider';

export function useNotificationList() {
  const query = useInfiniteQuery({
    queryKey: queryKeys.notificationList,
    queryFn: ({ pageParam }) => api.notifications.list(pageParam ? { cursor: pageParam } : {}),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.meta.hasMore && last.meta.nextCursor ? last.meta.nextCursor : undefined),
  });
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  return { ...query, items };
}

/** Badge count. Polled while the app is open, because the backend does not push yet. */
export function useUnreadCount() {
  const { status } = useAuth();
  return useQuery({
    queryKey: queryKeys.unreadCount,
    queryFn: () => api.notifications.unreadCount(),
    enabled: status === 'signedIn',
    refetchInterval: 60_000,
  });
}

function markLocally(pages: { pages: { items: AppNotification[] }[] } | undefined, /** A notification id, or 'all'. */ id: string) {
  if (!pages) return pages;
  const now = new Date().toISOString();
  return {
    ...pages,
    pages: pages.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => (id === 'all' || item.id === id ? { ...item, readAt: item.readAt ?? now } : item)),
    })),
  };
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.notifications.markRead(id),
    onMutate: (id) => {
      queryClient.setQueryData(queryKeys.notificationList, (old: Parameters<typeof markLocally>[0]) => markLocally(old, id));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications }),
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onMutate: () => {
      queryClient.setQueryData(queryKeys.notificationList, (old: Parameters<typeof markLocally>[0]) => markLocally(old, 'all'));
      queryClient.setQueryData(queryKeys.unreadCount, 0);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications }),
  });
}
