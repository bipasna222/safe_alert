import { useInfiniteQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { audit as auditApi } from '../api/endpoints';
import type { AuditEntry } from '../api/types';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner } from '../components/ui';
import { formatDateTime, titleCase } from '../lib/format';

/** Action filters offered; the API also accepts any exact `domain.verb`. */
const ACTIONS: { value: string; label: string }[] = [
  { value: 'report', label: 'Reports — all' },
  { value: 'report.verify', label: 'Report verified' },
  { value: 'report.reject', label: 'Report rejected' },
  { value: 'report.request_info', label: 'Information requested' },
  { value: 'report.mark_duplicate', label: 'Marked duplicate' },
  { value: 'report.resolve', label: 'Report resolved' },
  { value: 'report.reveal_reporter', label: 'Reporter contact revealed' },
  { value: 'zone', label: 'Zones — all' },
  { value: 'zone.create_draft', label: 'Zone drafted' },
  { value: 'zone.update_draft', label: 'Zone draft edited' },
  { value: 'zone.submit', label: 'Zone submitted' },
  { value: 'zone.return', label: 'Zone returned' },
  { value: 'zone.approve', label: 'Zone approved' },
  { value: 'zone.amend', label: 'Zone amended' },
  { value: 'zone.lift', label: 'Zone lifted' },
  { value: 'zone.discard_draft', label: 'Zone draft discarded' },
  { value: 'alert', label: 'Alerts — all' },
  { value: 'alert.issue', label: 'Alert issued' },
  { value: 'alert.update', label: 'Alert updated' },
  { value: 'alert.cancel', label: 'Alert cancelled' },
  { value: 'auth', label: 'Sign-in and passwords' },
  { value: 'staff', label: 'Staff accounts' },
  { value: 'audit', label: 'Audit log viewed' },
];

const TARGET_LINK: Record<string, string> = { DisasterReport: '/reports', AffectedArea: '/zones', Alert: '/alerts' };

function target(entry: AuditEntry) {
  if (!entry.target) return '—';
  // Alert updates/cancellations are their own records; only the original alert has a page.
  const base = entry.target.type === 'Alert' && entry.action !== 'alert.issue' ? undefined : TARGET_LINK[entry.target.type];
  const label = `${entry.target.type} ${entry.target.id.slice(-6)}`;
  return base ? <Link to={`${base}/${entry.target.id}`} className="text-navy-700 underline">{label}</Link> : label;
}

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<string | null>(null);
  const f = { action: params.get('action') ?? '', outcome: params.get('outcome') ?? '', from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const query = useInfiniteQuery({
    queryKey: ['audit', f],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => auditApi.list({
      ...(f.action ? { action: f.action } : {}),
      ...(f.outcome ? { outcome: f.outcome } : {}),
      ...(f.from ? { from: new Date(`${f.from}T00:00:00+05:45`).toISOString() } : {}),
      ...(f.to ? { to: new Date(new Date(`${f.to}T00:00:00+05:45`).getTime() + 86_400_000).toISOString() } : {}),
      ...(pageParam ? { cursor: pageParam } : {}),
    }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Audit log" subtitle="Append-only record of every sensitive action in your organisation. Viewing this log is itself recorded." />
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Audit filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Action" htmlFor="au-action"><Select id="au-action" value={f.action} onChange={(e) => set('action', e.target.value)}><option value="">All</option>{ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</Select></Field>
          <Field label="Outcome" htmlFor="au-outcome"><Select id="au-outcome" value={f.outcome} onChange={(e) => set('outcome', e.target.value)}><option value="">All</option><option value="success">Success</option><option value="failure">Failure</option><option value="denied">Denied</option></Select></Field>
          <Field label="From" htmlFor="au-from"><Input id="au-from" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field label="To (inclusive)" htmlFor="au-to"><Input id="au-to" type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {query.isPending ? <Spinner /> : query.isError ? <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div> : rows.length === 0 ? <EmptyState title="No entries match" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Summary</th><th className="px-4 py-2">Actor</th><th className="px-4 py-2">Target</th><th className="px-4 py-2">Outcome</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((e) => (
                  <Fragment key={e.id}>
                    <tr className="cursor-pointer align-top hover:bg-slate-50" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateTime(e.createdAt)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{e.action}</td>
                      <td className="max-w-md px-4 py-2.5">{e.summary ?? '—'}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{e.actor ? <>{titleCase(e.actor.role)}<br /><span className="font-mono">…{e.actor.id.slice(-6)}</span></> : 'System'}</td>
                      <td className="px-4 py-2.5 text-xs" onClick={(ev) => ev.stopPropagation()}>{target(e)}</td>
                      <td className="px-4 py-2.5"><Badge tone={e.outcome === 'success' ? 'success' : e.outcome === 'denied' ? 'danger' : 'warning'}>{titleCase(e.outcome)}</Badge></td>
                    </tr>
                    {open === e.id && (
                      <tr className="bg-slate-50"><td colSpan={6} className="px-4 py-2 font-mono text-xs text-slate-600">id {e.id}{e.actor ? ` · actor ${e.actor.id}` : ''}{e.target ? ` · target ${e.target.type}/${e.target.id}` : ''}{e.ip ? ` · ip ${e.ip}` : ''}{e.requestId ? ` · request ${e.requestId}` : ''}</td></tr>
                    )}
                  </Fragment>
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
