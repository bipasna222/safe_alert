import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCircle2, CornerUpLeft, FilePen, Plus, Save, Send, Siren, Trash2, X } from 'lucide-react';
import { useMemo, useReducer, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { alerts as alertsApi, reports as reportsApi, zones as zonesApi, type ZoneInput } from '../api/endpoints';
import type { Severity, Zone } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { MapView } from '../components/map/MapView';
import { ZoneEditorMap, ZoneEditorToolbar } from '../components/map/ZoneEditorMap';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, KeyValue, PageHeader, Select, Spinner, statusTone, Textarea } from '../components/ui';
import { ConfirmDialog } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, formatKm2, fromLocalInput, titleCase, toLocalInput } from '../lib/format';
import { fromGeometry, toGeometry, totalAreaKm2, validatePolygons, type LngLat } from '../lib/geo';
import { editorReducer, initialEditorState } from '../lib/polygonEditor';
import { CATEGORIES, SEVERITIES, ZONE_FILTERS } from '../lib/vocabulary';

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/* ───────────────────────────── List ───────────────────────────── */

export function ZonesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters = { status: params.get('status') ?? '', hazardType: params.get('hazardType') ?? '', severity: params.get('severity') ?? '' };
  const query = useInfiniteQuery({
    queryKey: ['zones', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => zonesApi.list({ ...(filters.status ? { status: filters.status } : {}), ...(filters.hazardType ? { hazardType: filters.hazardType } : {}), ...(filters.severity ? { severity: filters.severity } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader
        title="Danger zones"
        subtitle="Affected areas are drawn by an official, then approved by a different Government Admin. Only approved, currently valid zones are public and can be targeted by alerts."
        actions={can('zone:draft') ? <Button variant="primary" onClick={() => navigate('/zones/new')}><Plus className="size-4" /> Draw new zone</Button> : undefined}
      />
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-3" aria-label="Zone filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Status" htmlFor="z-status"><Select id="z-status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{ZONE_FILTERS.map((s) => <option key={s} value={s}>{s === 'active' ? 'Active (approved & valid)' : titleCase(s)}</option>)}</Select></Field>
          <Field label="Hazard" htmlFor="z-hazard"><Select id="z-hazard" value={filters.hazardType} onChange={(e) => set('hazardType', e.target.value)}><option value="">All</option>{CATEGORIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
          <Field label="Severity" htmlFor="z-sev"><Select id="z-sev" value={filters.severity} onChange={(e) => set('severity', e.target.value)}><option value="">All</option>{SEVERITIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {query.isPending ? <Spinner /> : query.isError ? <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div> : rows.length === 0 ? <EmptyState title="No zones match" hint={can('zone:draft') ? 'Draw a zone to define an affected area.' : undefined} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Zone</th><th className="px-4 py-2">Hazard</th><th className="px-4 py-2">Severity</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Area</th><th className="px-4 py-2">Valid until</th><th className="px-4 py-2">Drafted by</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((z) => (
                  <tr key={z.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/zones/${z.id}`)}>
                    <td className="px-4 py-2.5"><Link to={`/zones/${z.id}`} className="font-medium text-navy-800 hover:underline">{z.title}</Link>{z.version > 1 && <span className="ml-2 text-xs text-slate-500">v{z.version}</span>}</td>
                    <td className="px-4 py-2.5">{titleCase(z.hazardType)}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(z.severity)}>{titleCase(z.severity)}</Badge></td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(z.effectiveStatus)}>{titleCase(z.effectiveStatus)}</Badge></td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{formatKm2(z.areaKm2)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateTime(z.validUntil)}</td>
                    <td className="px-4 py-2.5 text-slate-600">{z.draftedBy?.name ?? '—'}</td>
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

/* ───────────────────────────── Detail / editor ───────────────────────────── */

export function ZonePage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const zone = useQuery({ queryKey: ['zone', id], queryFn: () => zonesApi.get(id as string), enabled: Boolean(id) });
  const fromReport = params.get('report');

  if (!id) return <ZoneDraftEditor key="new" evidenceFromReport={fromReport && OBJECT_ID.test(fromReport) ? fromReport : undefined} />;
  if (zone.isPending) return <Spinner />;
  if (zone.isError) return <ErrorState error={zone.error} onRetry={() => void zone.refetch()} />;
  return <ZoneDetail key={`${zone.data.id}:${zone.data.updatedAt}`} zone={zone.data} />;
}

interface DraftFields { title: string; description: string; hazardType: string; severity: Severity; evidence: string[] }
const fieldsOf = (z?: Zone): DraftFields => ({ title: z?.title ?? '', description: z?.description ?? '', hazardType: z?.hazardType ?? 'flood', severity: z?.severity ?? 'high', evidence: z?.evidenceReports ?? [] });

/** Draw a new zone, or edit a draft. The ONLY way geometry is created is by the official placing points. */
function ZoneDraftEditor({ zone, evidenceFromReport }: { zone?: Zone; evidenceFromReport?: string | undefined }) {
  const navigate = useNavigate();
  const toast = useToast();
  const client = useQueryClient();
  const initialRings = useMemo(() => (zone?.geometry ? fromGeometry(zone.geometry) : []), [zone]);
  const [fields, setFields] = useState<DraftFields>(() => ({ ...fieldsOf(zone), ...(evidenceFromReport && !zone ? { evidence: [evidenceFromReport] } : {}) }));
  const [editor, dispatch] = useReducer(editorReducer, initialEditorState(initialRings ?? []));
  const [newEvidence, setNewEvidence] = useState('');
  const [error, setError] = useState<unknown>(null);

  // Reference only: the report the zone was started from, and recent reports, shown as faint dots.
  const source = useQuery({ queryKey: ['report', evidenceFromReport], queryFn: () => reportsApi.get(evidenceFromReport as string), enabled: Boolean(evidenceFromReport) });
  const recent = useQuery({ queryKey: ['reports', 'reference'], queryFn: () => reportsApi.list({ limit: 100, order: 'desc', from: new Date(Date.now() - 14 * 86_400_000).toISOString() }) });
  const others = useQuery({ queryKey: ['zones', 'reference'], queryFn: () => zonesApi.list({ status: 'active', includeGeometry: true, limit: 100 }) });
  // Pre-fill the hazard from the source report once, without overriding a choice the user made.
  const [prefilled, setPrefilled] = useState(false);
  if (!prefilled && source.data && !zone) {
    setPrefilled(true);
    if ((CATEGORIES as readonly string[]).includes(source.data.category)) setFields((f) => ({ ...f, hazardType: source.data.category }));
  }

  const problems = editor.drawing === null ? validatePolygons(editor.polygons) : [];
  const area = totalAreaKm2(editor.polygons);
  const geometryChanged = JSON.stringify(editor.polygons) !== JSON.stringify(initialRings ?? []);
  const original = fieldsOf(zone);
  const fieldsChanged = JSON.stringify(fields) !== JSON.stringify(original);
  const dirty = geometryChanged || fieldsChanged;
  const titleOk = fields.title.trim().length >= 3;
  const canSave = titleOk && editor.drawing === null && problems.length === 0 && (!zone || dirty);

  const save = useMutation({
    mutationFn: async () => {
      if (!zone) {
        const input: ZoneInput = { title: fields.title.trim(), hazardType: fields.hazardType, severity: fields.severity, geometry: toGeometry(editor.polygons), ...(fields.description.trim() ? { description: fields.description.trim() } : {}), ...(fields.evidence.length ? { evidenceReportIds: fields.evidence } : {}) };
        return zonesApi.create(input);
      }
      const patch: Partial<ZoneInput> = {};
      if (fields.title !== original.title) patch.title = fields.title.trim();
      if (fields.description !== original.description) patch.description = fields.description.trim();
      if (fields.hazardType !== original.hazardType) patch.hazardType = fields.hazardType;
      if (fields.severity !== original.severity) patch.severity = fields.severity;
      if (JSON.stringify(fields.evidence) !== JSON.stringify(original.evidence)) patch.evidenceReportIds = fields.evidence;
      if (geometryChanged) patch.geometry = toGeometry(editor.polygons);
      return zonesApi.update(zone.id, patch);
    },
    onSuccess: (saved) => {
      setError(null);
      void client.invalidateQueries({ queryKey: ['zones'] });
      void client.invalidateQueries({ queryKey: ['stats'] });
      client.setQueryData(['zone', saved.id], saved);
      toast.success(zone ? 'Draft saved.' : 'Draft zone created. Submit it for approval when ready.');
      if (!zone) navigate(`/zones/${saved.id}`, { replace: true });
    },
    onError: setError,
  });

  const addEvidence = () => {
    const value = newEvidence.trim();
    if (!OBJECT_ID.test(value) || fields.evidence.includes(value)) return;
    setFields((f) => ({ ...f, evidence: [...f.evidence, value] }));
    setNewEvidence('');
  };
  const focus = source.data ? (source.data.incidentLocation.coordinates as LngLat) : undefined;
  const referenceReports = [...(source.data ? [source.data] : []), ...(recent.data?.items ?? []).filter((r) => r.id !== source.data?.id)];
  const apiError = error instanceof ApiError ? error : null;

  return (
    <div className="space-y-4">
      {zone && initialRings === null && <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">This zone’s shape has holes, which this editor cannot change safely. You can edit the other fields; the shape is kept as it is.</p>}
      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <Card title="Affected area" actions={<span className="text-sm text-slate-600" data-testid="area">{editor.polygons.length ? `Area ≈ ${formatKm2(area)}` : 'Nothing drawn yet'}</span>}>
          <div className="space-y-3">
            <ZoneEditorToolbar state={editor} dispatch={dispatch} />
            <ZoneEditorMap state={editor} dispatch={dispatch} readOnly={zone !== undefined && initialRings === null} reports={referenceReports} otherZones={(others.data?.items ?? []).filter((z) => z.lineage !== zone?.lineage)} focus={focus} height="min(65vh, 36rem)" />
            <p className="text-xs text-slate-600">Dots are reported incident points, shown for reference only. They are never turned into the area: draw the boundary of the area that is actually affected.</p>
            {problems.length > 0 && editor.polygons.length > 0 && (
              <ul role="alert" className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{problems.map((p) => <li key={p.message} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{p.message}</li>)}</ul>
            )}
          </div>
        </Card>
        <Card title={zone ? 'Draft details' : 'New zone'}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSave) save.mutate(); }} aria-label="Zone details">
            <Field label="Title" htmlFor="zone-title" error={fields.title && !titleOk ? 'At least 3 characters.' : undefined}><Input id="zone-title" value={fields.title} maxLength={150} onChange={(e) => setFields({ ...fields, title: e.target.value })} placeholder="e.g. Bagmati river flood zone (east bank)" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Hazard" htmlFor="zone-hazard"><Select id="zone-hazard" value={fields.hazardType} onChange={(e) => setFields({ ...fields, hazardType: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
              <Field label="Severity" htmlFor="zone-severity"><Select id="zone-severity" value={fields.severity} onChange={(e) => setFields({ ...fields, severity: e.target.value as Severity })}>{SEVERITIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></Field>
            </div>
            <Field label="Description (optional)" htmlFor="zone-desc"><Textarea id="zone-desc" maxLength={2000} value={fields.description} onChange={(e) => setFields({ ...fields, description: e.target.value })} /></Field>
            <Field label="Evidence reports" htmlFor="zone-evidence" hint="Shown to the approver as context. They do not shape the area.">
              <div className="flex gap-2"><Input id="zone-evidence" value={newEvidence} onChange={(e) => setNewEvidence(e.target.value)} placeholder="Report id" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addEvidence(); } }} /><Button size="sm" onClick={addEvidence} disabled={!OBJECT_ID.test(newEvidence.trim())}>Add</Button></div>
            </Field>
            {fields.evidence.length > 0 && (
              <ul className="space-y-1 text-xs">{fields.evidence.map((r) => (
                <li key={r} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1 font-mono"><Link to={`/reports/${r}`} className="truncate text-navy-700 underline">{r}</Link><button type="button" aria-label={`Remove evidence ${r}`} onClick={() => setFields({ ...fields, evidence: fields.evidence.filter((x) => x !== r) })} className="rounded p-0.5 hover:bg-slate-200"><X className="size-3.5" /></button></li>
              ))}</ul>
            )}
            {apiError && <div role="alert" className="rounded-md bg-crimson-50 p-3 text-sm text-crimson-700"><p className="font-medium">{apiError.message}</p>{apiError.issues.map((i) => <p key={i}>{i}</p>)}</div>}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit" variant="primary" disabled={!canSave} loading={save.isPending}><Save className="size-4" /> {zone ? 'Save changes' : 'Save draft'}</Button>
              {!zone && <Button onClick={() => navigate(-1)}>Cancel</Button>}
            </div>
            {!canSave && !save.isPending && (
              <p className="text-xs text-slate-500">{editor.drawing !== null ? 'Finish the polygon you are drawing first.' : !titleOk ? 'Give the zone a title.' : editor.polygons.length === 0 ? 'Draw the affected area on the map.' : problems.length ? 'Fix the problems with the shape.' : zone && !dirty ? 'No unsaved changes.' : ''}</p>
            )}
            {zone && dirty && <p className="text-xs font-medium text-amber-800" data-testid="unsaved">You have unsaved changes.</p>}
          </form>
        </Card>
      </div>
    </div>
  );
}

type ZoneDialog = null | 'submit' | 'discard' | 'approve' | 'return' | 'amend' | 'lift';

function ZoneDetail({ zone }: { zone: Zone }) {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<ZoneDialog>(null);
  const [validUntil, setValidUntil] = useState(() => toLocalInput(new Date(Date.now() + 48 * 3_600_000).toISOString()));
  const zoneAlerts = useQuery({ queryKey: ['alerts', { zoneId: zone.id }], queryFn: () => alertsApi.list({ zoneId: zone.id }), enabled: can('alert:read') && zone.status !== 'draft' });

  const isDrafter = zone.draftedBy?.id === user?.id;
  const canEdit = zone.status === 'draft' && can('zone:draft') && (isDrafter || user?.role === 'government_admin');
  const isActive = zone.effectiveStatus === 'approved';
  const activeAlerts = (zoneAlerts.data?.items ?? []).filter((a) => a.status === 'active');

  const refresh = (updated?: Zone) => {
    if (updated) client.setQueryData(['zone', updated.id], updated);
    void client.invalidateQueries({ queryKey: ['zone', zone.id] });
    void client.invalidateQueries({ queryKey: ['zones'] });
    void client.invalidateQueries({ queryKey: ['map'] });
    void client.invalidateQueries({ queryKey: ['stats'] });
  };
  const close = () => setDialog(null);
  const untilIso = validUntil ? fromLocalInput(validUntil) : '';
  const untilValid = Boolean(untilIso) && new Date(untilIso).getTime() > Date.now();

  const details: [string, React.ReactNode][] = [
    ['Hazard', titleCase(zone.hazardType)],
    ['Severity', <Badge key="s" tone={statusTone(zone.severity)}>{titleCase(zone.severity)}</Badge>],
    ['Area', formatKm2(zone.areaKm2)],
    ['Version', zone.supersedes ? <span key="v">{zone.version} (replaces <Link className="text-navy-700 underline" to={`/zones/${zone.supersedes}`}>previous version</Link>)</span> : String(zone.version)],
    ['Valid', zone.validUntil ? `${formatDateTime(zone.validFrom)} → ${formatDateTime(zone.validUntil)}` : 'Set when submitted'],
    ['Drafted by', zone.draftedBy ? `${zone.draftedBy.name} (${titleCase(zone.draftedBy.role)})` : '—'],
    ...(zone.submittedAt ? [['Submitted', formatDateTime(zone.submittedAt)] as [string, string]] : []),
    ...(zone.approvedBy ? [['Approved by', `${zone.approvedBy.name}, ${formatDateTime(zone.approvedAt)}`] as [string, string]] : []),
    ...(zone.liftedAt ? [['Lifted', `${formatDateTime(zone.liftedAt)}: ${zone.liftReason ?? ''}`] as [string, string]] : []),
  ];

  return (
    <>
      <Link to="/zones" className="mb-3 inline-flex items-center gap-1 text-sm text-navy-700 hover:underline"><ArrowLeft className="size-4" /> All zones</Link>
      <PageHeader title={zone.title} subtitle={zone.description} actions={<Badge tone={statusTone(zone.effectiveStatus)}>{titleCase(zone.effectiveStatus)}</Badge>} />
      {zone.status === 'draft' && zone.returnComment && (
        <p role="status" className="mb-4 flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><CornerUpLeft className="mt-0.5 size-4 shrink-0" /> <span><strong>Returned by the approver:</strong> {zone.returnComment}</span></p>
      )}

      {canEdit ? <ZoneDraftEditor zone={zone} /> : (
        <Card title="Affected area"><MapView zones={[zone]} height="min(60vh, 32rem)" /></Card>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Details" className="lg:col-span-2">
          <KeyValue items={details} />
          {zone.evidenceReports.length > 0 && (
            <div className="mt-4">
              <p className="text-sm text-slate-500">Evidence reports (context only)</p>
              <ul className="mt-1 flex flex-wrap gap-2">{zone.evidenceReports.map((r) => <li key={r}><Link to={`/reports/${r}`} className="font-mono text-xs text-navy-700 underline">{r}</Link></li>)}</ul>
            </div>
          )}
        </Card>
        <Card title="Workflow">
          <div className="flex flex-col gap-2">
            {zone.status === 'draft' && (canEdit ? (<>
              <Button variant="primary" onClick={() => setDialog('submit')}><Send className="size-4" /> Submit for approval</Button>
              <Button variant="danger" onClick={() => setDialog('discard')}><Trash2 className="size-4" /> Discard draft</Button>
              <p className="text-xs text-slate-500">Save your changes before submitting; only the saved version is submitted.</p>
            </>) : <p className="text-sm text-slate-600">Draft by {zone.draftedBy?.name ?? 'another official'}. Only they or a Government Admin can edit it.</p>)}

            {zone.status === 'pending_approval' && (can('zone:approve') ? (isDrafter ? (
              <p className="text-sm text-slate-700">You drafted this zone, so a <strong>different</strong> Government Admin must approve it (four-eyes rule).</p>
            ) : (<>
              <Button variant="primary" onClick={() => setDialog('approve')}><CheckCircle2 className="size-4" /> Approve and publish</Button>
              <Button onClick={() => setDialog('return')}><CornerUpLeft className="size-4" /> Return to drafter</Button>
            </>)) : <p className="text-sm text-slate-600">Awaiting approval by a Government Admin.</p>)}

            {zone.status === 'approved' && (<>
              {isActive && can('alert:issue') && <Button variant="danger" onClick={() => navigate(`/alerts?new=1&zone=${zone.id}`)}><Siren className="size-4" /> Issue emergency alert</Button>}
              {!isActive && <p className="text-sm text-slate-600">This zone’s validity has ended. It can no longer be targeted by alerts.</p>}
              {can('zone:draft') && <Button onClick={() => setDialog('amend')}><FilePen className="size-4" /> Edit boundary (new version)</Button>}
              {can('zone:approve') && <Button onClick={() => setDialog('lift')}>Lift zone</Button>}
            </>)}
            {['lifted', 'superseded'].includes(zone.status) && <p className="text-sm text-slate-600">This zone is closed and kept for the record.</p>}
          </div>
        </Card>
      </div>

      {can('alert:read') && zone.status !== 'draft' && (
        <Card title="Alerts for this zone" className="mt-4">
          {zoneAlerts.isPending ? <Spinner /> : zoneAlerts.isError ? <ErrorState error={zoneAlerts.error} /> : zoneAlerts.data.items.length === 0 ? <p className="text-sm text-slate-500">No alerts have been issued for this zone.</p> : (
            <ul className="divide-y divide-slate-100">{zoneAlerts.data.items.map((a) => (
              <li key={a.id}><Link to={`/alerts/${a.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-slate-50"><span className="font-medium">{a.title.en}</span><span className="flex items-center gap-2 text-xs text-slate-500">{formatDateTime(a.issuedAt)}<Badge tone={statusTone(a.level)}>{titleCase(a.level)}</Badge><Badge tone={a.status === 'active' ? 'danger' : 'neutral'}>{titleCase(a.status)}</Badge></span></Link></li>
            ))}</ul>
          )}
        </Card>
      )}

      <ConfirmDialog open={dialog === 'submit'} title="Submit this zone for approval?" description="A different Government Admin will review the boundary. Every danger zone must have an end time; it can be lifted earlier." confirmLabel="Submit for approval"
        onConfirm={async () => { if (!untilValid) throw new ApiError(400, 'VALIDATION_FAILED', 'Choose an end time in the future.'); refresh(await zonesApi.submit(zone.id, untilIso)); toast.success('Submitted for approval.'); }} onClose={close}>
        <Field label="Valid until (Nepal time)" htmlFor="valid-until" error={validUntil && !untilValid ? 'Must be in the future.' : undefined}><Input id="valid-until" type="datetime-local" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'discard'} tone="danger" title="Discard this draft?" description="The draft is removed. This is recorded in the audit log." confirmLabel="Discard draft"
        onConfirm={async () => { await zonesApi.discard(zone.id); refresh(); client.removeQueries({ queryKey: ['zone', zone.id] }); toast.success('Draft discarded.'); navigate('/zones'); }} onClose={close} />
      <ConfirmDialog open={dialog === 'approve'} title="Approve and publish this zone?" confirmLabel="Approve and publish"
        description={<><p>Approval publishes the area on the public map{zone.supersedes ? ' and replaces the previous version' : ''}, and lets alerts target everyone inside it until {formatDateTime(zone.validUntil)}.</p></>}
        acknowledge="I have checked the boundary against the evidence and it covers the area actually affected."
        reason={{ label: 'Approval note (optional)', minLength: 0, hint: 'Recorded in the audit log. At least 2 characters if given.' }}
        onConfirm={async (note) => { refresh(await zonesApi.approve(zone.id, note || undefined)); toast.success('Zone approved and published.'); }} onClose={close} />
      <ConfirmDialog open={dialog === 'return'} title="Return to the drafter" description="The zone goes back to draft. The drafter sees your comment." confirmLabel="Return to draft"
        reason={{ label: 'What needs to change?', minLength: 5, placeholder: 'e.g. The boundary cuts through the river; extend 500 m east.' }}
        onConfirm={async (comment) => { refresh(await zonesApi.returnToDraft(zone.id, comment)); toast.success('Returned to the drafter.'); }} onClose={close} />
      <ConfirmDialog open={dialog === 'amend'} title="Start a new version?" description="A new draft copy is created for you to edit. The current approved zone stays live until the new version is approved, so there is never a gap." confirmLabel="Create new version"
        onConfirm={async () => { const draft = await zonesApi.amend(zone.id); refresh(); toast.success('New draft version created.'); navigate(`/zones/${draft.id}`); }} onClose={close} />
      <ConfirmDialog open={dialog === 'lift'} tone="danger" title="Lift this danger zone?" confirmLabel="Lift zone"
        description={activeAlerts.length > 0 ? <p className="font-medium text-crimson-700">This zone has {activeAlerts.length} active alert{activeAlerts.length > 1 ? 's' : ''}. Send an all-clear for {activeAlerts.length > 1 ? 'them' : 'it'} before lifting.</p> : 'The zone is removed from the public map and can no longer be targeted by alerts.'}
        reason={{ label: 'Reason (recorded in the audit log)', minLength: 5, placeholder: 'e.g. Water levels have receded.' }}
        onConfirm={async (reason) => { refresh(await zonesApi.lift(zone.id, reason)); toast.success('Zone lifted.'); }} onClose={close} />
    </>
  );
}
