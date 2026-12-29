import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { reports as reportsApi, type ReportFilters } from '../api/endpoints';
import type { GovReport, RevealedContact } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { EvidenceViewer } from '../components/EvidenceViewer';
import { MapView } from '../components/map/MapView';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, KeyValue, PageHeader, Select, Spinner, statusTone, Textarea } from '../components/ui';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatCoord, formatDateTime, titleCase } from '../lib/format';

const STATUSES = ['submitted', 'under_review', 'needs_info', 'verified', 'rejected', 'duplicate', 'resolved', 'cancelled'];
const CATEGORIES = ['flood', 'landslide', 'earthquake', 'fire', 'storm_lightning', 'avalanche', 'building_collapse', 'road_blockage', 'other'];

export function ReportsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters: ReportFilters = {
    ...(params.get('status') ? { status: params.get('status') as string } : {}),
    ...(params.get('category') ? { category: params.get('category') as string } : {}),
    ...(params.get('from') ? { from: new Date(`${params.get('from')}T00:00:00+05:45`).toISOString() } : {}),
    ...(params.get('to') ? { to: new Date(`${params.get('to')}T23:59:59+05:45`).toISOString() } : {}),
    order: (params.get('order') as 'asc' | 'desc' | null) ?? 'desc',
  };
  const query = useInfiniteQuery({
    queryKey: ['reports', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => reportsApi.list({ ...filters, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Disaster reports" subtitle="Citizens appear only as a pseudonym. Report locations are single points where citizens said an incident is — not affected areas." />
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Report filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Status" htmlFor="f-status"><Select id="f-status" value={params.get('status') ?? ''} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
          <Field label="Category" htmlFor="f-cat"><Select id="f-cat" value={params.get('category') ?? ''} onChange={(e) => set('category', e.target.value)}><option value="">All</option>{CATEGORIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
          <Field label="From" htmlFor="f-from"><Input id="f-from" type="date" value={params.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field label="To" htmlFor="f-to"><Input id="f-to" type="date" value={params.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} /></Field>
          <Field label="Order" htmlFor="f-order"><Select id="f-order" value={params.get('order') ?? 'desc'} onChange={(e) => set('order', e.target.value)}><option value="desc">Newest first</option><option value="asc">Oldest first</option></Select></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {query.isPending ? <Spinner /> : query.isError ? <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div> : rows.length === 0 ? <EmptyState title="No reports match" hint="Change the filters, or wait for new reports." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Reported</th><th className="px-4 py-2">Category</th><th className="px-4 py-2">Description</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Reporter</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/reports/${r.id}`)}>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateTime(r.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium"><Link to={`/reports/${r.id}`} className="text-navy-800 hover:underline">{titleCase(r.category)}</Link></td>
                    <td className="max-w-xs truncate px-4 py-2.5">{r.description}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(r.status)}>{titleCase(r.status)}</Badge></td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{r.reporterPseudonym}</td>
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

type DialogName = null | 'review' | 'verify' | 'reject' | 'info' | 'duplicate' | 'resolve' | 'reveal';

export function ReportDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<DialogName>(null);
  const [duplicateOf, setDuplicateOf] = useState('');
  const [contact, setContact] = useState<RevealedContact | null>(null);
  const report = useQuery({ queryKey: ['report', id], queryFn: () => reportsApi.get(id) });

  const act = useMutation({
    mutationFn: ({ action, body }: { action: Parameters<typeof reportsApi.action>[1]; body?: object }) => reportsApi.action(id, action, body),
    onSuccess: (updated: GovReport) => {
      client.setQueryData(['report', id], (old: GovReport | undefined) => ({ ...updated, ...(old?.timeline ? { timeline: old.timeline } : {}) }));
      void client.invalidateQueries({ queryKey: ['report', id] });
      void client.invalidateQueries({ queryKey: ['reports'] });
      void client.invalidateQueries({ queryKey: ['stats'] });
    },
  });
  const run = (action: Parameters<typeof reportsApi.action>[1], message: string, body?: (reason: string) => object) => async (reason: string) => {
    await act.mutateAsync({ action, body: body?.(reason) ?? {} });
    toast.success(message);
  };

  if (report.isPending) return <Spinner />;
  if (report.isError) return <ErrorState error={report.error} onRetry={() => void report.refetch()} />;
  const r = report.data;
  const [lng, lat] = r.incidentLocation.coordinates;
  const canVerify = can('disaster_report:verify');
  const open = (name: DialogName) => () => setDialog(name);

  return (
    <>
      <Link to="/reports" className="mb-3 inline-flex items-center gap-1 text-sm text-navy-700 hover:underline"><ArrowLeft className="size-4" /> All reports</Link>
      <PageHeader title={titleCase(r.category)} subtitle={`Reported ${formatDateTime(r.createdAt)} by ${r.reporterPseudonym}`} actions={<Badge tone={statusTone(r.status)}>{titleCase(r.status)}</Badge>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Report">
            <p className="mb-4 whitespace-pre-wrap text-slate-900">{r.description}</p>
            <KeyValue items={[
              ['Reported point', <span key="p">{formatCoord([lng, lat])}{r.accuracyMeters !== undefined && ` (±${r.accuracyMeters} m, ${r.locationSource})`}</span>],
              ['Address', r.address ?? '—'],
              ['Severity (by reporter)', r.selfSeverity ? titleCase(r.selfSeverity) : '—'],
              ...(r.reviewNote ? [['Review note', r.reviewNote] as [string, string]] : []),
              ...(r.rejectionReason ? [['Rejection reason', r.rejectionReason] as [string, string]] : []),
              ...(r.duplicateOf ? [['Duplicate of', <Link key="d" className="text-navy-700 underline" to={`/reports/${r.duplicateOf}`}>{r.duplicateOf}</Link>] as [string, React.ReactNode]] : []),
            ]} />
          </Card>
          <Card title="Evidence"><EvidenceViewer media={r.media} /></Card>
          <Card title="Location">
            <MapView reports={[r]} focusReportId={r.id} height="18rem" />
            <p className="mt-2 text-xs text-slate-500">This marker is only where the citizen said the incident is. It does <strong>not</strong> mark an affected area; officials define affected areas separately as polygons.</p>
          </Card>
          <Card title="History">
            {(r.timeline ?? []).length === 0 ? <EmptyState title="No history yet" /> : (
              <ol className="space-y-3">
                {r.timeline?.map((t) => (
                  <li key={t.id} className="border-l-2 border-slate-200 pl-3 text-sm">
                    <p className="text-xs text-slate-500">{formatDateTime(t.createdAt)} · {t.author ? titleCase(t.author.role) : 'System'} · <Badge tone={t.visibility === 'internal' ? 'neutral' : 'info'}>{t.visibility === 'internal' ? 'Internal' : 'Seen by reporter'}</Badge></p>
                    <p className="mt-0.5">{t.note}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Actions">
            {!canVerify ? <p className="text-sm text-slate-600">Your role can view this report but not change it.</p> : (
              <div className="flex flex-col gap-2">
                {r.status === 'submitted' && <Button variant="primary" onClick={open('review')}>Start review</Button>}
                {r.status === 'under_review' && (<>
                  <Button variant="primary" onClick={open('verify')}>Verify report</Button>
                  <Button onClick={open('info')}>Ask reporter for more information</Button>
                  <Button onClick={open('duplicate')}>Mark as duplicate</Button>
                  <Button variant="danger" onClick={open('reject')}>Reject report</Button>
                </>)}
                {r.status === 'needs_info' && <p className="text-sm text-slate-600">Waiting for the reporter to answer your question.</p>}
                {r.status === 'verified' && <Button variant="primary" onClick={open('resolve')}>Mark incident resolved</Button>}
                {['rejected', 'duplicate', 'resolved', 'cancelled'].includes(r.status) && <p className="text-sm text-slate-600">This report is closed.</p>}
              </div>
            )}
            {can('reporter:reveal_government') && <Button className="mt-3 w-full" onClick={open('reveal')}><Eye className="size-4" /> Reveal reporter contact</Button>}
          </Card>
          <Card title="Next step"><p className="text-sm text-slate-700">Verifying a report does not create a danger zone or send an alert. To warn people, an official draws the affected area and a second official approves it.</p>
            {can('zone:draft') && <Link to={`/zones/new?report=${r.id}`} className="mt-3 inline-block text-sm text-navy-700 underline">Draw a danger zone with this report as evidence</Link>}</Card>
        </div>
      </div>

      <ConfirmDialog open={dialog === 'review'} title="Start reviewing this report?" description="The reporter will be told an official has started reviewing it." confirmLabel="Start review" onConfirm={run('start-review', 'Review started.')} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'verify'} title="Verify this report?" description="You are confirming the report is credible. The reporter is notified. This does not create a danger zone or an alert." confirmLabel="Verify" onConfirm={run('verify', 'Report verified.', (note) => (note ? { note } : {}))} reason={{ label: 'Verification note (internal, optional)', minLength: 0, hint: 'Visible to staff only; never shown to the reporter.' }} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'reject'} title="Reject this report?" tone="danger" description="The reporter will see the reason you give." confirmLabel="Reject report" reason={{ label: 'Reason shown to the reporter', minLength: 5, placeholder: 'e.g. The photo shows a different location.' }} onConfirm={run('reject', 'Report rejected.', (reason) => ({ reason }))} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'info'} title="Ask the reporter for more information" confirmLabel="Send request" reason={{ label: 'Your question (shown to the reporter)', minLength: 5 }} onConfirm={run('request-info', 'Request sent.', (message) => ({ message }))} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'duplicate'} title="Mark as duplicate" description="Paste the id of the report this one repeats. A person decides; nothing is merged automatically." confirmLabel="Mark duplicate" onConfirm={run('duplicate', 'Marked as duplicate.', () => ({ duplicateOf: duplicateOf.trim() }))} onClose={() => setDialog(null)}>
        <Field label="Original report id" htmlFor="dup-id"><Input id="dup-id" value={duplicateOf} onChange={(e) => setDuplicateOf(e.target.value)} placeholder="24-character report id" /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'resolve'} title="Mark the incident as resolved?" description="Use this when the incident is over. The reporter is thanked and told. Lifting a danger zone and cancelling alerts are separate actions." confirmLabel="Mark resolved" reason={{ label: 'Note (internal, optional)', minLength: 0 }} onConfirm={run('resolve', 'Marked as resolved.', (note) => (note ? { note } : {}))} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'reveal'} title="Reveal the reporter’s contact details" tone="danger" description="This is recorded in the audit log with your reason, and the reporter is notified that an official accessed their details." confirmLabel="Reveal contact" reason={{ label: 'Why do you need their contact details?', minLength: 10, placeholder: 'e.g. Need to call to confirm the exact bridge location.' }} acknowledge="I need this for an official purpose and understand it is logged." onConfirm={async (reason) => { setContact(await reportsApi.reveal(id, reason)); }} onClose={() => setDialog(null)} />
      <Modal open={contact !== null} title="Reporter contact (confidential)" onClose={() => setContact(null)}>
        {contact && (<div className="space-y-2 text-sm"><KeyValue items={[['Name', contact.displayName], ['Phone', contact.phone ?? '—'], ['E-mail', contact.email ?? '—'], ['Language', contact.language === 'ne' ? 'Nepali' : 'English']]} /><p className="rounded bg-amber-50 p-2 text-xs text-amber-900">Do not copy these details elsewhere. Close this window when done.</p><div className="text-right"><Button onClick={() => setContact(null)}>Close</Button></div></div>)}
      </Modal>
      {act.isError && <Textarea className="sr-only" readOnly aria-hidden value="" />}
    </>
  );
}
