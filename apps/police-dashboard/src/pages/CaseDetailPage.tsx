import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Eye, Lock, MapPin, Radio } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { cases as casesApi, officers as officersApi } from '../api/endpoints';
import type { Officer, OutcomeCode, PoliceCase, Priority, RevealedContact, Tracking } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { EvidenceViewer } from '../components/EvidenceViewer';
import { CaseMap, type MapOfficer, type MapRoute } from '../components/map/CaseMap';
import { Badge, Button, Card, EmptyState, ErrorState, Field, KeyValue, PageHeader, Select, Spinner, statusTone, Textarea } from '../components/ui';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatCoord, formatDateTime, titleCase } from '../lib/format';
import { ageSeconds, distanceMeters, estimateArrival, formatAge, formatDistance, formatDuration, type LngLat } from '../lib/geo';
import { fetchRoute, roadRoutingConfigured, type Route } from '../lib/routing';
import { CATEGORIES, OUTCOMES, PRIORITIES, STAGES, STAGE_OF, STATUS_LABEL, dispatchActions, fieldActions, isTrackable, type DispatchAction, type FieldAction } from '../lib/workflow';

/* ───────────── Workflow stepper ───────────── */

function Stepper({ c }: { c: PoliceCase }) {
  const stage = STAGE_OF[c.status];
  const current = (STAGES as readonly string[]).indexOf(stage);
  if (c.status === 'rejected') return <p role="status" className="rounded-md border border-crimson-600/30 bg-crimson-50 p-3 text-sm text-crimson-700"><strong>Rejected.</strong> The reporter was told the reason (see history).</p>;
  return (
    <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Case workflow">
      {STAGES.map((s, i) => {
        const done = i < current || c.status === 'closed';
        const active = i === current && c.status !== 'closed';
        return (
          <li key={s} aria-current={active ? 'step' : undefined} className={`rounded-md border px-2 py-1.5 text-center text-xs font-medium ${active ? 'border-navy-700 bg-navy-800 text-white' : done ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-500'}`}>
            {done && <Check className="mr-1 inline size-3" aria-hidden />}{s}
          </li>
        );
      })}
    </ol>
  );
}

/* ───────────── Live tracking ───────────── */

const routeKey = (p?: LngLat) => (p ? `${p[0].toFixed(4)},${p[1].toFixed(4)}` : ''); // ~10 m: re-route only after real movement

function useRoute(from: LngLat | undefined, to: LngLat) {
  return useQuery({
    queryKey: ['route', routeKey(from), routeKey(to)],
    queryFn: ({ signal }) => fetchRoute(from as LngLat, to, signal),
    enabled: Boolean(from),
    staleTime: 60_000,
  });
}

function OfficerRow({ o, incident, route }: { o: Tracking['officers'][number]; incident: LngLat; route?: Route | undefined }) {
  const pos = o.location?.coordinates as LngLat | undefined;
  const straight = pos ? distanceMeters(pos, incident) : undefined;
  const eta = route ?? (straight !== undefined ? { meters: estimateArrival(straight).roadMeters, seconds: estimateArrival(straight).seconds, source: 'estimate' as const } : undefined);
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-2.5" data-testid={`tracked-${o.officerId}`}>
      <div>
        <p className="font-medium">{o.displayName} <span className="font-mono text-xs text-slate-500">{o.badgeNumber}</span></p>
        <p className="text-xs text-slate-500">{titleCase(o.role)} · {titleCase(o.assignmentStatus)} · position {formatAge(o.locationAgeSeconds)}</p>
        {o.stale && <p className="text-xs font-medium text-amber-800">{pos ? 'Position is out of date — the officer’s device has stopped reporting.' : 'No position: the officer is not sharing a location.'}</p>}
      </div>
      {straight !== undefined && eta && (
        <div className="text-right text-sm">
          <p><strong>{formatDistance(straight)}</strong> <span className="text-xs text-slate-500">straight line</span></p>
          <p data-testid="eta">{eta.source === 'road' ? 'ETA' : 'ETA ≈'} <strong>{formatDuration(eta.seconds)}</strong> <span className="text-xs text-slate-500">({formatDistance(eta.meters)} {eta.source === 'road' ? 'by road' : 'estimated road'})</span></p>
        </div>
      )}
    </li>
  );
}

function TrackingPanel({ c }: { c: PoliceCase }) {
  const tracking = useQuery({ queryKey: ['tracking', c.id], queryFn: () => casesApi.tracking(c.id), refetchInterval: 10_000, refetchIntervalInBackground: false, retry: false });
  const incident = c.incidentLocation.coordinates as LngLat;
  const primary = tracking.data?.officers.find((o) => o.role === 'primary');
  const route = useRoute(primary?.location?.coordinates as LngLat | undefined, incident);
  const mapOfficers: MapOfficer[] = (tracking.data?.officers ?? []).filter((o) => o.location).map((o) => ({
    id: o.officerId, label: o.badgeNumber.slice(-4) || o.displayName.slice(0, 3), name: o.displayName, stale: o.stale,
    position: [(o.location as NonNullable<typeof o.location>).coordinates[1], (o.location as NonNullable<typeof o.location>).coordinates[0]],
    detail: `${titleCase(o.role)} · ${formatAge(o.locationAgeSeconds)}`,
  }));
  const routes: MapRoute[] = route.data && primary ? [{ id: primary.officerId, path: route.data.path, source: route.data.source }] : [];
  return (
    <Card title={<span className="flex items-center gap-2"><Radio className="size-4 text-emerald-700" aria-hidden /> Live tracking</span>} actions={tracking.data && <span className="text-xs text-slate-500">Updated {formatDateTime(tracking.data.retrievedAt)} · every 10 s</span>}>
      <div className="space-y-3">
        <CaseMap incident={c.incidentLocation} accuracyMeters={c.accuracyMeters} officers={mapOfficers} routes={routes} height="24rem" />
        {tracking.isPending ? <Spinner label="Locating assigned officers…" /> : tracking.isError ? <ErrorState error={tracking.error} /> : (
          <ul className="divide-y divide-slate-100">{tracking.data.officers.map((o) => <OfficerRow key={o.officerId} o={o} incident={incident} route={o.officerId === primary?.officerId ? route.data : undefined} />)}</ul>
        )}
        <p className="flex gap-1.5 rounded bg-slate-50 p-2 text-xs text-slate-600"><Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />{tracking.data?.policy ?? 'Positions are shown only for officers on an active assignment to this case.'}{!roadRoutingConfigured() && ' Routes are straight-line estimates (no road-routing service is configured).'}</p>
      </div>
    </Card>
  );
}

/* ───────────── Assignment picker ───────────── */

export function rankOfficers(list: Officer[], incident: LngLat) {
  return list
    .map((o) => ({ o, meters: o.lastLocation ? distanceMeters(o.lastLocation.coordinates as LngLat, incident) : undefined }))
    .sort((a, b) => Number(b.o.available) - Number(a.o.available) || (a.meters ?? Infinity) - (b.meters ?? Infinity));
}

function OfficerPicker({ c, value, onChange, exclude }: { c: PoliceCase; value: string; onChange: (id: string) => void; exclude: string[] }) {
  const list = useQuery({ queryKey: ['officers', 'on_duty', c.stationId], queryFn: () => officersApi.list({ dutyStatus: 'on_duty', stationId: c.stationId }) });
  const incident = c.incidentLocation.coordinates as LngLat;
  if (list.isPending) return <Spinner label="Loading on-duty officers…" />;
  if (list.isError) return <ErrorState error={list.error} />;
  const ranked = rankOfficers(list.data.items.filter((o) => !exclude.includes(o.id)), incident);
  if (ranked.length === 0) return <EmptyState title="No on-duty officers at this station" hint="Officers must be on duty to be assigned." />;
  return (
    <fieldset className="max-h-72 space-y-1.5 overflow-y-auto" aria-label="Choose an officer">
      {ranked.map(({ o, meters }) => (
        <label key={o.id} className={`flex cursor-pointer items-center justify-between gap-3 rounded-md border p-2.5 text-sm ${value === o.id ? 'border-navy-700 bg-navy-100' : 'border-slate-200'}`}>
          <span className="flex items-center gap-2">
            <input type="radio" name="officer" value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} />
            <span><span className="font-medium">{o.displayName}</span> <span className="font-mono text-xs text-slate-500">{o.badgeNumber}</span>{o.rank && <span className="text-xs text-slate-500"> · {o.rank}</span>}<br />
              <span className="text-xs">{o.available ? <span className="text-emerald-700">Available</span> : <span className="text-amber-800">Busy · {o.activeAssignments} active</span>} · position {formatAge(ageSeconds(o.lastLocationAt))}</span></span>
          </span>
          <span className="text-right text-xs text-slate-600">{meters !== undefined ? <><strong className="text-sm text-slate-900">{formatDistance(meters)}</strong><br />≈ {formatDuration(estimateArrival(meters).seconds)}</> : 'no position'}</span>
        </label>
      ))}
    </fieldset>
  );
}

/* ───────────── Page ───────────── */

type Dialog = null | DispatchAction | FieldAction | 'reveal';

function resolutionNote(c: PoliceCase): string | undefined {
  const t = c.timeline ?? [];
  const i = t.map((e) => e.toStatus).lastIndexOf('resolved');
  return i >= 0 ? t.slice(i + 1).find((e) => e.type === 'note')?.note : undefined;
}

export function CaseDetailPage() {
  const { id = '' } = useParams();
  const { user, can } = useAuth();
  const toast = useToast();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [officerId, setOfficerId] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [category, setCategory] = useState('');
  const [outcome, setOutcome] = useState<OutcomeCode>('resolved_on_scene');
  const [noteText, setNoteText] = useState('');
  const [noteVisibility, setNoteVisibility] = useState<'internal' | 'reporter'>('internal');
  const [contact, setContact] = useState<RevealedContact | null>(null);
  const query = useQuery({ queryKey: ['case', id], queryFn: () => casesApi.get(id), refetchInterval: 20_000 });

  const refresh = (updated?: PoliceCase) => {
    if (updated) client.setQueryData(['case', id], updated);
    void client.invalidateQueries({ queryKey: ['case', id] });
    void client.invalidateQueries({ queryKey: ['cases'] });
    void client.invalidateQueries({ queryKey: ['stats'] });
    void client.invalidateQueries({ queryKey: ['officers'] });
    void client.invalidateQueries({ queryKey: ['tracking', id] });
    void client.invalidateQueries({ queryKey: ['mine'] });
  };
  const addNote = useMutation({
    mutationFn: () => casesApi.note(id, noteText.trim(), noteVisibility),
    onSuccess: () => { setNoteText(''); refresh(); toast.success('Note added.'); },
  });

  const c = query.data;
  const dispatch = useMemo(() => (c ? dispatchActions(c, can) : []), [c, can]);
  const field = useMemo(() => (c && user ? fieldActions(c, user) : []), [c, user]);
  if (query.isPending) return <Spinner />;
  if (query.isError || !c) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;

  const open = (d: Dialog) => () => {
    setOfficerId('');
    setPriority(c.priority);
    setCategory(c.category);
    setDialog(d);
  };
  const close = () => setDialog(null);
  const run = (fn: (reason: string) => Promise<PoliceCase>, message: string) => async (reason: string) => { refresh(await fn(reason)); toast.success(message); };
  const [lng, lat] = c.incidentLocation.coordinates;
  const primary = c.assignments?.find((a) => a.role === 'primary' && (a.status === 'assigned' || a.status === 'acknowledged'));
  const showTracking = can('officer:track') && isTrackable(c.status);
  const summary = resolutionNote(c);
  const noteApi = addNote.error instanceof ApiError ? addNote.error : null;

  const details: [string, ReactNode][] = [
    ['Reported point', <span key="p">{formatCoord([lng, lat])}{c.accuracyMeters !== undefined && ` (±${Math.round(c.accuracyMeters)} m, ${c.locationSource})`}</span>],
    ['Address', c.address ?? '—'],
    ['Source', titleCase(c.source)],
    ['Reporter', c.reporterPseudonym ?? '—'],
    ['Received', formatDateTime(c.createdAt)],
    ...(c.ackDeadlineAt && c.status === 'assigned' ? [['Acknowledge by', formatDateTime(c.ackDeadlineAt)] as [string, string]] : []),
  ];
  const DISPATCH_LABEL: Record<DispatchAction, string> = { 'start-verification': 'Start verification', verify: 'Verify case', assign: c.isSos && c.status === 'new' ? 'Dispatch officer now (SOS)' : 'Assign officer', reassign: 'Reassign primary officer', support: 'Add support officer', complete: 'Mark completed', reject: 'Reject case', reprioritise: 'Change priority' };
  const FIELD_LABEL: Record<FieldAction, string> = { acknowledge: 'Acknowledge assignment', decline: 'Decline assignment', en_route: 'I am en route', on_scene: 'I am on scene', resolve: 'Resolve case' };

  return (
    <>
      <Link to={can('police_dashboard:read') ? '/cases' : '/my'} className="mb-3 inline-flex items-center gap-1 text-sm text-navy-700 hover:underline"><ArrowLeft className="size-4" /> {can('police_dashboard:read') ? 'All cases' : 'My assignments'}</Link>
      <PageHeader title={`${titleCase(c.category)} · ${c.caseNumber}`} subtitle={STATUS_LABEL[c.status]}
        actions={<div className="flex flex-wrap gap-2">{c.isSos && <Badge tone="danger">SOS</Badge>}<Badge tone={statusTone(c.priority)}>{titleCase(c.priority)} priority</Badge><Badge tone={statusTone(c.status)}>{STAGE_OF[c.status]}</Badge></div>} />
      <div className="mb-4"><Stepper c={c} /></div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {showTracking ? <TrackingPanel c={c} /> : (
            <Card title={<span className="flex items-center gap-2"><MapPin className="size-4" aria-hidden /> Incident location</span>}>
              <CaseMap incident={c.incidentLocation} accuracyMeters={c.accuracyMeters} height="18rem" />
              {can('officer:track') && <p className="mt-2 text-xs text-slate-500">Officer positions appear here only while the case is actively assigned.</p>}
            </Card>
          )}
          <Card title="Report">
            <p className="mb-4 whitespace-pre-wrap text-slate-900">{c.description}</p>
            <KeyValue items={details} />
          </Card>
          <Card title="Evidence"><EvidenceViewer media={c.media} /></Card>
          {(c.status === 'resolved' || c.status === 'closed') && (
            <Card title="Resolution summary">
              <KeyValue items={[['Outcome', OUTCOMES.find((o) => o.value === c.outcomeCode)?.label ?? '—'], ['Resolved', formatDateTime(c.resolvedAt)], ['Officer’s summary', summary ?? '—'], ['Status', c.status === 'closed' ? 'Completed' : 'Awaiting sign-off by a dispatcher']]} />
            </Card>
          )}
          <Card title="Investigation notes and history">
            {can('police_case:note') && !['closed', 'rejected'].includes(c.status) && (
              <form className="mb-4 space-y-2" aria-label="Add note" onSubmit={(e) => { e.preventDefault(); if (noteText.trim().length >= 2) addNote.mutate(); }}>
                <Field label="Add an investigation note" htmlFor="note-text"><Textarea id="note-text" maxLength={2000} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="e.g. Witness says the vehicle left towards Teku." /></Field>
                <div className="flex flex-wrap items-center gap-3">
                  {user?.role !== 'police_officer' && (
                    <Select aria-label="Note visibility" value={noteVisibility} onChange={(e) => setNoteVisibility(e.target.value as 'internal' | 'reporter')} className="!w-auto"><option value="internal">Internal (staff only)</option><option value="reporter">Visible to the reporter</option></Select>
                  )}
                  <Button type="submit" variant="primary" size="sm" disabled={noteText.trim().length < 2} loading={addNote.isPending}>Add note</Button>
                </div>
                {noteApi && <p role="alert" className="text-sm text-crimson-700">{noteApi.message}</p>}
              </form>
            )}
            {(c.timeline ?? []).length === 0 ? <EmptyState title="No history yet" /> : (
              <ol className="space-y-3">
                {[...(c.timeline ?? [])].reverse().map((t) => (
                  <li key={t.id} className="border-l-2 border-slate-200 pl-3 text-sm">
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">{formatDateTime(t.createdAt)} · {t.author ? titleCase(t.author.role) : 'System'} · {titleCase(t.type)}
                      {t.toStatus && <Badge tone={statusTone(t.toStatus)}>{t.fromStatus ? `${STATUS_LABEL[t.fromStatus as PoliceCase['status']] ?? t.fromStatus} → ` : ''}{STATUS_LABEL[t.toStatus as PoliceCase['status']] ?? t.toStatus}</Badge>}
                      <Badge tone={t.visibility === 'internal' ? 'neutral' : 'info'}>{t.visibility === 'internal' ? 'Internal' : 'Seen by reporter'}</Badge></p>
                    {t.note && <p className="mt-0.5 whitespace-pre-wrap">{t.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Actions">
            <div className="flex flex-col gap-2">
              {dispatch.map((a) => (
                <Button key={a} variant={a === 'reject' ? 'danger' : ['verify', 'assign', 'complete', 'start-verification'].includes(a) ? 'primary' : 'secondary'} onClick={open(a)}>{DISPATCH_LABEL[a]}</Button>
              ))}
              {field.map((a) => <Button key={a} variant={a === 'decline' ? 'danger' : 'primary'} onClick={open(a)}>{FIELD_LABEL[a]}</Button>)}
              {dispatch.length === 0 && field.length === 0 && <p className="text-sm text-slate-600">{['closed', 'rejected'].includes(c.status) ? 'This case is closed.' : c.status === 'resolved' ? 'Resolved by the officer. A dispatcher marks it completed.' : c.status === 'assigned' && primary ? `Waiting for ${primary.officerName ?? 'the officer'} to acknowledge.` : 'No action for your role at this stage.'}</p>}
            </div>
            {can('reporter:reveal_police') && c.reporterPseudonym && <Button className="mt-3 w-full" onClick={open('reveal')}><Eye className="size-4" /> Reveal reporter contact</Button>}
          </Card>
          <Card title="Assignment history">
            {(c.assignments ?? []).length === 0 ? <p className="text-sm text-slate-500">No officer has been assigned yet.</p> : (
              <ol className="space-y-2 text-sm">
                {c.assignments?.map((a) => (
                  <li key={a.id} className="rounded-md bg-slate-50 p-2">
                    <p className="flex items-center justify-between gap-2"><span><Link to={`/officers/${a.officerId}`} className="font-medium text-navy-800 hover:underline">{a.officerName || 'Officer'}</Link> <span className="font-mono text-xs text-slate-500">{a.badgeNumber}</span></span><Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge></p>
                    <p className="text-xs text-slate-500">{titleCase(a.role)} · assigned {formatDateTime(a.assignedAt)}{a.acknowledgedAt ? ` · acknowledged ${formatDateTime(a.acknowledgedAt)}` : ''}</p>
                    {a.declinedReason && <p className="text-xs text-crimson-700">Declined: {a.declinedReason}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      {/* Dispatcher / admin */}
      <ConfirmDialog open={dialog === 'start-verification'} title="Start verifying this case?" description="Marks the case as under verification so other dispatchers know you have it. The reporter still sees “received”." confirmLabel="Start verification" onConfirm={run(() => casesApi.startVerification(id), 'Verification started.')} onClose={close} />
      <ConfirmDialog open={dialog === 'verify'} title="Verify this case" description="Confirms the report is genuine and actionable, and sets its urgency. It can then be assigned." confirmLabel="Verify case"
        reason={{ label: 'Verification note (internal, optional)', minLength: 0, hint: 'How you verified it. Staff only. At least 2 characters if given.' }}
        onConfirm={run((note) => casesApi.verify(id, { priority, ...(category !== c.category ? { category } : {}), ...(note ? { note } : {}) }), 'Case verified.')} onClose={close}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Priority" htmlFor="v-priority"><Select id="v-priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select></Field>
          <Field label="Category" htmlFor="v-category"><Select id="v-category" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>
        </div>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'reprioritise'} title="Change priority" confirmLabel="Save priority" canConfirm={priority !== c.priority} reason={{ label: 'Why (internal, optional)', minLength: 0 }}
        onConfirm={run((note) => casesApi.verify(id, { priority, ...(note ? { note } : {}) }), 'Priority updated.')} onClose={close}>
        <Field label="Priority" htmlFor="r-priority"><Select id="r-priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'reject'} tone="danger" title="Reject this case?" description="Use this when the report cannot be acted on. The reporter is notified with the reason you give. This cannot be undone." confirmLabel="Reject case"
        reason={{ label: 'Reason (shown to the reporter)', minLength: 5, placeholder: 'e.g. Duplicate of an existing case at this location.' }}
        onConfirm={run((reason) => casesApi.reject(id, reason), 'Case rejected.')} onClose={close} />
      <ConfirmDialog open={dialog === 'assign'} title={c.isSos && c.status === 'new' ? 'Dispatch an officer to this SOS' : 'Assign an officer'} confirmLabel="Assign officer" canConfirm={Boolean(officerId)}
        description="Sorted by availability, then straight-line distance from the reported point. The officer is notified and must acknowledge within 5 minutes." onConfirm={run(() => casesApi.assign(id, officerId), 'Officer assigned.')} onClose={close}>
        <OfficerPicker c={c} value={officerId} onChange={setOfficerId} exclude={[]} />
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'support'} title="Add a support officer" confirmLabel="Add support" canConfirm={Boolean(officerId)} onConfirm={run(() => casesApi.assign(id, officerId, 'support'), 'Support officer added.')} onClose={close}>
        <OfficerPicker c={c} value={officerId} onChange={setOfficerId} exclude={(c.assignments ?? []).filter((a) => a.status === 'assigned' || a.status === 'acknowledged').map((a) => a.officerId)} />
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'reassign'} tone="danger" title="Reassign the primary officer" confirmLabel="Reassign" canConfirm={Boolean(officerId)}
        description={`${primary?.officerName ?? 'The current officer'} loses access to the case; the new officer must acknowledge.`}
        reason={{ label: 'Reason (recorded in the history)', minLength: 5, placeholder: 'e.g. Officer’s vehicle broke down.' }}
        onConfirm={run((reason) => casesApi.reassign(id, officerId, reason), 'Case reassigned.')} onClose={close}>
        <OfficerPicker c={c} value={officerId} onChange={setOfficerId} exclude={primary ? [primary.officerId] : []} />
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'complete'} title="Mark this case completed?" confirmLabel="Mark completed" acknowledge="I have reviewed the officer’s resolution summary."
        description={<KeyValue items={[['Outcome', OUTCOMES.find((o) => o.value === c.outcomeCode)?.label ?? '—'], ['Officer’s summary', summary ?? '—']]} />}
        reason={{ label: 'Closing note (internal, optional)', minLength: 0 }}
        onConfirm={run((note) => casesApi.complete(id, note || undefined), 'Case completed.')} onClose={close} />

      {/* Officer */}
      <ConfirmDialog open={dialog === 'acknowledge'} title="Acknowledge this assignment?" description="Confirms you have the case and are responding. The dispatcher sees it immediately." confirmLabel="Acknowledge" onConfirm={run(() => casesApi.acknowledge(id), 'Assignment acknowledged.')} onClose={close} />
      <ConfirmDialog open={dialog === 'decline'} tone="danger" title="Decline this assignment?" description="The case goes back to the dispatcher for someone else." confirmLabel="Decline" reason={{ label: 'Reason', minLength: 5, placeholder: 'e.g. Already attending a road accident.' }} onConfirm={run((reason) => casesApi.decline(id, reason), 'Assignment declined.')} onClose={close} />
      <ConfirmDialog open={dialog === 'en_route'} title="Report: en route" description="The reporter is told a responder is on the way." confirmLabel="I am en route" reason={{ label: 'Progress note (internal, optional)', minLength: 0 }} onConfirm={run((note) => casesApi.progress(id, 'en_route', note || undefined), 'Marked en route.')} onClose={close} />
      <ConfirmDialog open={dialog === 'on_scene'} title="Report: on scene" description="The reporter is told a responder has arrived." confirmLabel="I am on scene" reason={{ label: 'Progress note (internal, optional)', minLength: 0 }} onConfirm={run((note) => casesApi.progress(id, 'on_scene', note || undefined), 'Marked on scene.')} onClose={close} />
      <ConfirmDialog open={dialog === 'resolve'} title="Resolve this case" confirmLabel="Resolve case" description="Record what happened. A dispatcher reviews your summary and marks the case completed."
        reason={{ label: 'Resolution summary', minLength: 10, placeholder: 'What you found, what was done, and anything the next shift should know.' }}
        onConfirm={run((note) => casesApi.resolve(id, outcome, note), 'Case resolved.')} onClose={close}>
        <Field label="Outcome" htmlFor="outcome"><Select id="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as OutcomeCode)}>{OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
      </ConfirmDialog>

      <ConfirmDialog open={dialog === 'reveal'} tone="danger" title="Reveal the reporter’s contact details" description="Recorded in the audit log with your reason; the reporter is told that an officer accessed their details." confirmLabel="Reveal contact"
        reason={{ label: 'Why do you need their contact details?', minLength: 10, placeholder: 'e.g. Need to call for the exact entrance.' }} acknowledge="I need this for an operational purpose and understand it is logged."
        onConfirm={async (reason) => { setContact(await casesApi.reveal(id, reason)); }} onClose={close} />
      <Modal open={contact !== null} title="Reporter contact (confidential)" onClose={() => setContact(null)}>
        {contact && <div className="space-y-2 text-sm"><KeyValue items={[['Name', contact.displayName], ['Phone', contact.phone ?? '—'], ['E-mail', contact.email ?? '—'], ['Language', contact.language === 'ne' ? 'Nepali' : 'English']]} /><p className="rounded bg-amber-50 p-2 text-xs text-amber-900">Do not copy these details elsewhere. Close this window when done.</p><div className="text-right"><Button onClick={() => setContact(null)}>Close</Button></div></div>}
      </Modal>
    </>
  );
}

