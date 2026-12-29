import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { officers as officersApi, stations as stationsApi } from '../api/endpoints';
import { Badge, Button, Card, EmptyState, ErrorState, Field, PageHeader, Select, Spinner, statusTone } from '../components/ui';
import { formatDateTime, titleCase } from '../lib/format';
import { ageSeconds, formatAge } from '../lib/geo';
import { STATUS_LABEL } from '../lib/workflow';

export function OfficersPage() {
  const [params, setParams] = useSearchParams();
  const dutyStatus = params.get('duty') ?? '';
  const stationId = params.get('station') ?? '';
  const available = params.get('available') ?? '';
  const stations = useQuery({ queryKey: ['stations'], queryFn: () => stationsApi.list() });
  const list = useQuery({
    queryKey: ['officers', 'list', dutyStatus, stationId, available],
    queryFn: () => officersApi.list({ ...(dutyStatus ? { dutyStatus } : {}), ...(stationId ? { stationId } : {}), ...(available ? { available: available as 'true' | 'false' } : {}) }),
    refetchInterval: 30_000,
  });
  const set = (key: string, value: string) => setParams((p) => { const n = new URLSearchParams(p); if (value) n.set(key, value); else n.delete(key); return n; }, { replace: true });
  const stationName = (id: string) => stations.data?.items.find((s) => s.id === id)?.name ?? '…';

  return (
    <>
      <PageHeader title="Officers" subtitle="Availability of officers at your stations. Positions are shown only for officers on duty." />
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-3" aria-label="Officer filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Station" htmlFor="o-station"><Select id="o-station" value={stationId} onChange={(e) => set('station', e.target.value)}><option value="">All my stations</option>{stations.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Duty" htmlFor="o-duty"><Select id="o-duty" value={dutyStatus} onChange={(e) => set('duty', e.target.value)}><option value="">Any</option><option value="on_duty">On duty</option><option value="off_duty">Off duty</option><option value="on_leave">On leave</option></Select></Field>
          <Field label="Availability" htmlFor="o-avail"><Select id="o-avail" value={available} onChange={(e) => set('available', e.target.value)}><option value="">Any</option><option value="true">Available now</option><option value="false">Busy or off duty</option></Select></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {list.isPending ? <Spinner /> : list.isError ? <div className="p-4"><ErrorState error={list.error} /></div> : list.data.items.length === 0 ? <EmptyState title="No officers match" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Officer</th><th className="px-4 py-2">Station</th><th className="px-4 py-2">Duty</th><th className="px-4 py-2">Availability</th><th className="px-4 py-2">Active cases</th><th className="px-4 py-2">Position</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-2.5"><Link to={`/officers/${o.id}`} className="font-medium text-navy-800 hover:underline">{o.displayName}</Link> <span className="font-mono text-xs text-slate-500">{o.badgeNumber}</span>{o.rank && <span className="block text-xs text-slate-500">{o.rank}</span>}</td>
                    <td className="px-4 py-2.5">{o.stationIds.map(stationName).join(', ')}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(o.dutyStatus)}>{titleCase(o.dutyStatus)}</Badge></td>
                    <td className="px-4 py-2.5">{o.available ? <Badge tone="success">Available</Badge> : o.dutyStatus === 'on_duty' ? <Badge tone="warning">Busy</Badge> : <span className="text-slate-400">—</span>}</td>
                    <td className="px-4 py-2.5 tabular-nums">{o.activeAssignments}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{o.dutyStatus === 'on_duty' ? formatAge(ageSeconds(o.lastLocationAt)) : 'hidden (off duty)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

export function OfficerDetailPage() {
  const { id = '' } = useParams();
  const roster = useQuery({ queryKey: ['officers', 'list', '', '', ''], queryFn: () => officersApi.list() });
  const history = useInfiniteQuery({
    queryKey: ['officers', 'history', id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => officersApi.history(id, pageParam),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const officer = roster.data?.items.find((o) => o.id === id);
  const rows = history.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <Link to="/officers" className="mb-3 inline-flex items-center gap-1 text-sm text-navy-700 hover:underline"><ArrowLeft className="size-4" /> Officers</Link>
      <PageHeader title={officer?.displayName ?? 'Officer'} subtitle={officer ? `${officer.badgeNumber}${officer.rank ? ` · ${officer.rank}` : ''}` : undefined} />
      {officer && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Badge tone={statusTone(officer.dutyStatus)}>{titleCase(officer.dutyStatus)}</Badge>
          {officer.available ? <Badge tone="success">Available</Badge> : <Badge tone="neutral">{officer.activeAssignments} active {officer.activeAssignments === 1 ? 'case' : 'cases'}</Badge>}
        </div>
      )}
      <Card title="Assignment history" className="overflow-hidden">
        {history.isPending ? <Spinner /> : history.isError ? <ErrorState error={history.error} /> : rows.length === 0 ? <EmptyState title="No assignments yet" /> : (
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Assigned</th><th className="px-4 py-2">Case</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Assignment</th><th className="px-4 py-2">Case status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 whitespace-nowrap">{formatDateTime(a.assignedAt)}</td>
                    <td className="px-4 py-2.5"><Link to={`/cases/${a.case.id}`} className="font-mono text-xs text-navy-800 hover:underline">{a.case.caseNumber}</Link> {titleCase(a.case.category)}{a.case.isSos && <Badge tone="danger">SOS</Badge>}</td>
                    <td className="px-4 py-2.5">{titleCase(a.role)}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge>{a.declinedReason && <span className="block text-xs text-crimson-700">{a.declinedReason}</span>}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(a.case.status)}>{STATUS_LABEL[a.case.status]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history.hasNextPage && <div className="pt-3 text-center"><Button loading={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>Load more</Button></div>}
      </Card>
    </>
  );
}
