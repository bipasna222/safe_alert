import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { cases as casesApi, type CaseFilters } from '../api/endpoints';
import { Badge, Button, Card, EmptyState, ErrorState, Field, PageHeader, Select, Spinner, statusTone } from '../components/ui';
import { formatDateTime, titleCase } from '../lib/format';
import { CATEGORIES, PRIORITIES, STATUS_GROUPS, STATUS_LABEL } from '../lib/workflow';

export function CasesPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const filters: CaseFilters = {
    ...(get('status') ? { status: get('status') } : {}),
    ...(get('priority') ? { priority: get('priority') } : {}),
    ...(get('category') ? { category: get('category') } : {}),
    ...(get('isSos') ? { isSos: get('isSos') as 'true' | 'false' } : {}),
    ...(get('open') === 'true' && !get('status') ? { open: 'true' as const } : {}),
    sortBy: (get('sort') || 'priorityRank') as 'priorityRank' | 'createdAt',
    order: get('sort') === 'createdAt' ? 'desc' : 'asc',
  };
  const query = useInfiniteQuery({
    queryKey: ['cases', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => casesApi.list({ ...filters, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Cases" subtitle="Reports routed to your stations. Reporters appear only as a pseudonym; most urgent first." />
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Case filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Status" htmlFor="c-status">
            <Select id="c-status" value={get('status')} onChange={(e) => set('status', e.target.value)}>
              <option value="">All</option>
              {STATUS_GROUPS.map((g) => <optgroup key={g.stage} label={g.stage}>{g.statuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</optgroup>)}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="c-priority"><Select id="c-priority" value={get('priority')} onChange={(e) => set('priority', e.target.value)}><option value="">All</option>{PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select></Field>
          <Field label="Category" htmlFor="c-category"><Select id="c-category" value={get('category')} onChange={(e) => set('category', e.target.value)}><option value="">All</option>{CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
          <Field label="Show" htmlFor="c-open"><Select id="c-open" value={`${get('open')}|${get('isSos')}`} onChange={(e) => { const [open = '', sos = ''] = e.target.value.split('|'); set('open', open); set('isSos', sos); }}><option value="|">All cases</option><option value="true|">Open cases only</option><option value="true|true">Open SOS only</option></Select></Field>
          <Field label="Sort" htmlFor="c-sort"><Select id="c-sort" value={get('sort') || 'priorityRank'} onChange={(e) => set('sort', e.target.value === 'priorityRank' ? '' : e.target.value)}><option value="priorityRank">Most urgent first</option><option value="createdAt">Newest first</option></Select></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {query.isPending ? <Spinner /> : query.isError ? <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div> : rows.length === 0 ? <EmptyState title="No cases match" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[50rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Case</th><th className="px-4 py-2">Reported</th><th className="px-4 py-2">Category</th><th className="px-4 py-2">Description</th><th className="px-4 py-2">Priority</th><th className="px-4 py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className={`cursor-pointer hover:bg-slate-50 ${c.isSos && !['closed', 'rejected', 'resolved'].includes(c.status) ? 'bg-crimson-50/60' : ''}`} onClick={() => navigate(`/cases/${c.id}`)}>
                    <td className="px-4 py-2.5 whitespace-nowrap"><Link to={`/cases/${c.id}`} className="font-mono text-xs text-navy-800 hover:underline">{c.caseNumber}</Link>{c.isSos && <span className="ml-1.5"><Badge tone="danger">SOS</Badge></span>}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateTime(c.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium">{titleCase(c.category)}</td>
                    <td className="max-w-xs truncate px-4 py-2.5">{c.description}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(c.priority)}>{titleCase(c.priority)}</Badge></td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(c.status)}>{STATUS_LABEL[c.status]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {query.hasNextPage && <div className="border-t border-slate-100 p-3 text-center"><Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>Load more</Button></div>}
      </Card>
    </>
  );
}
