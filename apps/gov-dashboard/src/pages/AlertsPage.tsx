import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BellRing, Megaphone, PencilLine, Plus, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { alerts as alertsApi, zones as zonesApi, type AlertInput } from '../api/endpoints';
import type { Alert, AlertLevel, AlertRecord, Localized, Zone } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { MapView } from '../components/map/MapView';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, KeyValue, PageHeader, Select, Spinner, statusTone, Textarea } from '../components/ui';
import { ConfirmDialog } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, fromLocalInput, titleCase, toLocalInput } from '../lib/format';
import { ALERT_LEVELS } from '../lib/vocabulary';

const LEVEL_HINT: Record<AlertLevel, string> = {
  critical: 'Immediate danger to life. Delivered at the highest priority to everyone inside the zone.',
  advisory: 'Prepare or take precautions.',
  info: 'For information; no action needed.',
};

/* ───────────────────────── Bilingual message fields ───────────────────────── */

export interface Content { level: AlertLevel; titleEn: string; titleNe: string; bodyEn: string; bodyNe: string; instrEn: string; instrNe: string }
const emptyContent: Content = { level: 'advisory', titleEn: '', titleNe: '', bodyEn: '', bodyNe: '', instrEn: '', instrNe: '' };
const loc = (en: string, ne: string): Localized => ({ en: en.trim(), ...(ne.trim() ? { ne: ne.trim() } : {}) });
const len = (s: string, min: number, max: number) => s.trim().length === 0 || (s.trim().length >= min && s.trim().length <= max);

/** Field-level problems, mirroring the API's rules (it re-checks everything). */
export function contentProblems(c: Content): Partial<Record<keyof Content, string>> {
  const p: Partial<Record<keyof Content, string>> = {};
  if (c.titleEn.trim().length < 2) p.titleEn = 'An English headline is required (2–120 characters).';
  else if (!len(c.titleEn, 2, 120)) p.titleEn = '2–120 characters.';
  if (!len(c.titleNe, 2, 120)) p.titleNe = '2–120 characters.';
  if (c.bodyEn.trim().length < 2) p.bodyEn = 'An English message is required (2–500 characters).';
  else if (!len(c.bodyEn, 2, 500)) p.bodyEn = '2–500 characters.';
  if (!len(c.bodyNe, 2, 500)) p.bodyNe = '2–500 characters.';
  if (!len(c.instrEn, 2, 1000)) p.instrEn = '2–1000 characters.';
  if (!len(c.instrNe, 2, 1000)) p.instrNe = '2–1000 characters.';
  if (!c.instrEn.trim() && c.instrNe.trim()) p.instrEn = 'Add English instructions too.';
  return p;
}

function ContentFields({ value, onChange, idPrefix }: { value: Content; onChange: (c: Content) => void; idPrefix: string }) {
  const problems = contentProblems(value);
  const touched = (k: keyof Content) => value[k] !== '' ? problems[k] : undefined;
  const set = (k: keyof Content) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1 block text-sm font-medium text-slate-700">Level</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {ALERT_LEVELS.map((level) => (
            <label key={level} className={`flex cursor-pointer flex-col rounded-md border p-2.5 text-sm ${value.level === level ? (level === 'critical' ? 'border-crimson-600 bg-crimson-50' : 'border-navy-700 bg-navy-100') : 'border-slate-300'}`}>
              <span className="flex items-center gap-2 font-medium"><input type="radio" name={`${idPrefix}-level`} value={level} checked={value.level === level} onChange={() => onChange({ ...value, level })} /> {titleCase(level)}</span>
              <span className="mt-1 text-xs text-slate-600">{LEVEL_HINT[level]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Headline (English)" htmlFor={`${idPrefix}-title-en`} error={touched('titleEn')} hint="Shown on the lock screen. No personal details."><Input id={`${idPrefix}-title-en`} maxLength={120} value={value.titleEn} onChange={set('titleEn')} /></Field>
        <Field label="Headline (नेपाली, optional)" htmlFor={`${idPrefix}-title-ne`} error={touched('titleNe')}><Input id={`${idPrefix}-title-ne`} lang="ne" maxLength={120} value={value.titleNe} onChange={set('titleNe')} /></Field>
        <Field label="Message (English)" htmlFor={`${idPrefix}-body-en`} error={touched('bodyEn')} hint="What is happening and what to do."><Textarea id={`${idPrefix}-body-en`} maxLength={500} value={value.bodyEn} onChange={set('bodyEn')} /></Field>
        <Field label="Message (नेपाली, optional)" htmlFor={`${idPrefix}-body-ne`} error={touched('bodyNe')}><Textarea id={`${idPrefix}-body-ne`} lang="ne" maxLength={500} value={value.bodyNe} onChange={set('bodyNe')} /></Field>
        <Field label="Safety instructions (English, optional)" htmlFor={`${idPrefix}-instr-en`} error={touched('instrEn') ?? problems.instrEn}><Textarea id={`${idPrefix}-instr-en`} maxLength={1000} value={value.instrEn} onChange={set('instrEn')} /></Field>
        <Field label="Safety instructions (नेपाली, optional)" htmlFor={`${idPrefix}-instr-ne`} error={touched('instrNe')}><Textarea id={`${idPrefix}-instr-ne`} lang="ne" maxLength={1000} value={value.instrNe} onChange={set('instrNe')} /></Field>
      </div>
    </div>
  );
}

/* ───────────────────────── Composer ───────────────────────── */

function AlertComposer({ initialZone, onDone }: { initialZone: string; onDone: (alert?: Alert) => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const zones = useQuery({ queryKey: ['zones', { status: 'active', geometry: true }], queryFn: () => zonesApi.list({ status: 'active', includeGeometry: true, limit: 100 }) });
  const [zoneId, setZoneId] = useState(initialZone);
  const [content, setContent] = useState<Content>(emptyContent);
  const [districts, setDistricts] = useState('');
  const [expires, setExpires] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const zone: Zone | undefined = zones.data?.items.find((z) => z.id === zoneId);
  const districtCodes = districts.split(/[\s,]+/).map((d) => d.trim().toUpperCase()).filter(Boolean);
  const expiresIso = expires ? fromLocalInput(expires) : undefined;
  const expiresProblem = expiresIso && (new Date(expiresIso).getTime() <= Date.now() ? 'Must be in the future.' : zone?.validUntil && expiresIso > zone.validUntil ? `Cannot be after the zone ends (${formatDateTime(zone.validUntil)}).` : undefined);
  const ready = Boolean(zone) && Object.keys(contentProblems(content)).length === 0 && !expiresProblem && districtCodes.length <= 50 && districtCodes.every((d) => d.length <= 20);

  const issue = useMutation({
    mutationFn: () => {
      const input: AlertInput = {
        zoneId, level: content.level, title: loc(content.titleEn, content.titleNe), body: loc(content.bodyEn, content.bodyNe),
        ...(content.instrEn.trim() ? { instructions: loc(content.instrEn, content.instrNe) } : {}),
        informDistrictCodes: districtCodes, ...(expiresIso ? { expiresAt: expiresIso } : {}), ...(content.level === 'critical' ? { confirm: true } : {}),
      };
      return alertsApi.issue(input);
    },
    onSuccess: (alert) => {
      void client.invalidateQueries({ queryKey: ['alerts'] });
      void client.invalidateQueries({ queryKey: ['stats'] });
      toast.success(`Alert issued to ${alert.audience.inside + alert.audience.outside} people.`);
      onDone(alert);
    },
  });

  return (
    <Card title={<span className="flex items-center gap-2"><Megaphone className="size-4" /> New emergency alert</span>} className="mb-4 border-crimson-600/30">
      {zones.isPending ? <Spinner label="Loading approved zones…" /> : zones.isError ? <ErrorState error={zones.error} /> : zones.data.items.length === 0 ? (
        <EmptyState title="No approved zone to target" hint="Alerts can only be sent to an approved, currently valid danger zone. Draw a zone and have it approved first." />
      ) : (
        <form className="space-y-4" aria-label="New alert" onSubmit={(e) => { e.preventDefault(); if (ready) setReviewing(true); }}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Field label="Target zone (approved areas only)" htmlFor="alert-zone">
                <Select id="alert-zone" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  <option value="">Choose a zone…</option>
                  {zones.data.items.map((z) => <option key={z.id} value={z.id}>{z.title} · {titleCase(z.hazardType)} · until {formatDateTime(z.validUntil)}</option>)}
                </Select>
              </Field>
              {initialZone && !zones.data.items.some((z) => z.id === initialZone) && <p role="alert" className="text-sm text-crimson-700">The requested zone is not approved and currently valid, so it cannot be targeted.</p>}
              <Field label="Also inform residents of districts (optional)" htmlFor="alert-districts" hint="District codes, comma-separated (e.g. KTM, LAL). They get an information notice if they are not inside the zone.">
                <Input id="alert-districts" value={districts} onChange={(e) => setDistricts(e.target.value)} placeholder="KTM, LAL" />
              </Field>
              <Field label="Expires (optional, Nepal time)" htmlFor="alert-expires" error={expiresProblem || undefined} hint="Defaults to the end of the zone’s validity.">
                <Input id="alert-expires" type="datetime-local" value={expires} max={zone?.validUntil ? toLocalInput(zone.validUntil) : undefined} onChange={(e) => setExpires(e.target.value)} />
              </Field>
            </div>
            <div>{zone ? <MapView zones={[zone]} height="16rem" /> : <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-slate-300 text-sm text-slate-500">Choose a zone to see its area</div>}</div>
          </div>
          <ContentFields value={content} onChange={setContent} idPrefix="new" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" disabled={!ready}><BellRing className="size-4" /> Review and send…</Button>
            <Button onClick={() => onDone()}>Cancel</Button>
          </div>
        </form>
      )}
      <ConfirmDialog open={reviewing} tone={content.level === 'critical' ? 'danger' : 'primary'} title={content.level === 'critical' ? 'Send a CRITICAL alert?' : 'Send this alert?'} confirmLabel={content.level === 'critical' ? 'Send critical alert' : 'Send alert'}
        acknowledge={content.level === 'critical' ? 'I confirm there is an immediate danger to life in this zone and this critical alert should be sent now.' : undefined}
        onConfirm={() => issue.mutateAsync()} onClose={() => setReviewing(false)}
        description={
          <div className="space-y-2">
            <KeyValue items={[['Zone', zone?.title ?? ''], ['Level', <Badge key="l" tone={statusTone(content.level)}>{titleCase(content.level)}</Badge>], ['Headline', content.titleEn], ['Also inform', districtCodes.join(', ') || 'Nobody outside the zone'], ['Expires', expiresIso ? formatDateTime(expiresIso) : `With the zone (${formatDateTime(zone?.validUntil)})`]]} />
            <p className="rounded bg-slate-50 p-2 text-xs text-slate-600">It reaches citizens whose recent location is inside the zone{districtCodes.length ? ', plus residents of the listed districts' : ''}. Sent alerts cannot be edited or recalled: you can send an update or cancel it with an all-clear or correction.</p>
          </div>
        } />
    </Card>
  );
}

/* ───────────────────────── History list ───────────────────────── */

export function AlertsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const composing = params.get('new') === '1' && can('alert:issue');
  const filters = { status: params.get('status') ?? '', level: params.get('level') ?? '' };
  const query = useInfiniteQuery({
    queryKey: ['alerts', filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => alertsApi.list({ ...(filters.status ? { status: filters.status } : {}), ...(filters.level ? { level: filters.level } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const set = (key: string, value: string) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const closeComposer = (alert?: Alert) => { if (alert) navigate(`/alerts/${alert.id}`); else setParams((p) => { const next = new URLSearchParams(p); next.delete('new'); next.delete('zone'); return next; }); };
  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Alerts and notification history" subtitle="Every alert, update and cancellation sent, with how many people it reached. Counts only — never who."
        actions={can('alert:issue') && !composing ? <Button variant="danger" onClick={() => set('new', '1')}><Plus className="size-4" /> New alert</Button> : undefined} />
      {composing && <AlertComposer initialZone={params.get('zone') ?? ''} onDone={closeComposer} />}
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-2" aria-label="Alert filters" onSubmit={(e) => e.preventDefault()}>
          <Field label="Status" htmlFor="a-status"><Select id="a-status" value={filters.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option><option value="active">Active</option><option value="cancelled">Cancelled</option><option value="expired">Expired</option></Select></Field>
          <Field label="Level" htmlFor="a-level"><Select id="a-level" value={filters.level} onChange={(e) => set('level', e.target.value)}><option value="">All</option>{ALERT_LEVELS.map((l) => <option key={l} value={l}>{titleCase(l)}</option>)}</Select></Field>
        </form>
      </Card>
      <Card className="overflow-hidden !p-0">
        {query.isPending ? <Spinner /> : query.isError ? <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div> : rows.length === 0 ? <EmptyState title="No alerts" hint="Alerts you issue for approved zones will be listed here." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Issued</th><th className="px-4 py-2">Alert</th><th className="px-4 py-2">Zone</th><th className="px-4 py-2">Level</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Reached</th><th className="px-4 py-2 text-right">Updates</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((a) => (
                  <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/alerts/${a.id}`)}>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateTime(a.issuedAt)}<br /><span className="text-xs">{a.issuedBy.name}</span></td>
                    <td className="px-4 py-2.5"><Link to={`/alerts/${a.id}`} className="font-medium text-navy-800 hover:underline">{a.title.en}</Link></td>
                    <td className="px-4 py-2.5 text-slate-700">{a.zone.title}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(a.level)}>{titleCase(a.level)}</Badge></td>
                    <td className="px-4 py-2.5"><Badge tone={a.status === 'active' ? 'danger' : 'neutral'}>{titleCase(a.status)}</Badge></td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{a.audience.inside + a.audience.outside}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{a.updates ?? 0}</td>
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

/* ───────────────────────── Detail ───────────────────────── */

/**
 * The content now in force: the latest update, else the original. The server builds an update
 * from the ORIGINAL plus the fields sent, so the dashboard always sends the complete content
 * (see `updateBody`) — otherwise a later update would silently undo an earlier one.
 */
export function currentContent(alert: Alert): Content {
  const updates = (alert.history ?? []).filter((h) => h.kind === 'update');
  const r: AlertRecord = updates[updates.length - 1] ?? alert;
  return { level: r.level, titleEn: r.title.en, titleNe: r.title.ne ?? '', bodyEn: r.body.en, bodyNe: r.body.ne ?? '', instrEn: r.instructions?.en ?? '', instrNe: r.instructions?.ne ?? '' };
}

const sameContent = (a: Content, b: Content) => JSON.stringify(a) === JSON.stringify(b);

/** Full replacement content for `POST /gov/alerts/:id/update`. */
export function updateBody(draft: Content, current: Content) {
  return {
    ...(draft.level !== current.level ? { level: draft.level } : {}),
    title: loc(draft.titleEn, draft.titleNe),
    body: loc(draft.bodyEn, draft.bodyNe),
    ...(draft.instrEn.trim() ? { instructions: loc(draft.instrEn, draft.instrNe) } : {}),
    ...(draft.level === 'critical' ? { confirm: true } : {}),
  };
}

function Message({ record }: { record: AlertRecord }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">{record.title.en}{record.title.ne && <span lang="ne" className="ml-2 font-normal text-slate-600">{record.title.ne}</span>}</p>
      <p className="whitespace-pre-wrap">{record.body.en}</p>
      {record.body.ne && <p lang="ne" className="whitespace-pre-wrap text-slate-600">{record.body.ne}</p>}
      {record.instructions && <div className="rounded bg-slate-50 p-2"><p className="text-xs font-medium text-slate-500">Instructions</p><p className="whitespace-pre-wrap">{record.instructions.en}</p>{record.instructions.ne && <p lang="ne" className="text-slate-600">{record.instructions.ne}</p>}</div>}
    </div>
  );
}

export function AlertDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const client = useQueryClient();
  const alert = useQuery({ queryKey: ['alert', id], queryFn: () => alertsApi.get(id) });
  const zone = useQuery({ queryKey: ['zone', alert.data?.zone.id], queryFn: () => zonesApi.get(alert.data?.zone.id as string), enabled: Boolean(alert.data) && can('zone:read') });
  const [dialog, setDialog] = useState<null | 'update' | 'cancel'>(null);
  const [draft, setDraft] = useState<Content>(emptyContent);
  const [cancelType, setCancelType] = useState<'all_clear' | 'correction'>('all_clear');
  const [cancelMsg, setCancelMsg] = useState({ en: '', ne: '' });

  if (alert.isPending) return <Spinner />;
  if (alert.isError) return <ErrorState error={alert.error} onRetry={() => void alert.refetch()} />;
  const a = alert.data;
  const now = currentContent(a);
  const refresh = (updated: Alert) => {
    client.setQueryData(['alert', id], updated);
    void client.invalidateQueries({ queryKey: ['alerts'] });
    void client.invalidateQueries({ queryKey: ['stats'] });
  };
  const instructionsCleared = now.instrEn !== '' && draft.instrEn.trim() === '';
  const updateReady = !sameContent(draft, now) && !instructionsCleared && Object.keys(contentProblems(draft)).length === 0;
  const cancelMsgOk = (cancelMsg.en.trim() === '' && cancelMsg.ne.trim() === '') || (len(cancelMsg.en, 2, 500) && cancelMsg.en.trim() !== '' && len(cancelMsg.ne, 2, 500));
  const timeline: AlertRecord[] = [a, ...(a.history ?? [])];
  const editable = a.status === 'active' && can('alert:issue');

  const kv: [string, ReactNode][] = [
    ['Zone', <Link key="z" to={`/zones/${a.zone.id}`} className="text-navy-700 underline">{a.zone.title}</Link>],
    ['Hazard', `${titleCase(a.zone.hazardType)} · ${titleCase(a.zone.severity)} severity`],
    ['Issued', `${formatDateTime(a.issuedAt)} by ${a.issuedBy.name}`],
    ['Expires', formatDateTime(a.expiresAt)],
    ['Also informed', a.informDistrictCodes.length ? a.informDistrictCodes.join(', ') : 'No districts'],
    ...(a.cancellation ? [['Cancelled', `${titleCase(a.cancellation.type)} · ${formatDateTime(a.cancellation.at)} by ${a.cancellation.by.name}: ${a.cancellation.reason}`] as [string, string]] : []),
  ];

  return (
    <>
      <Link to="/alerts" className="mb-3 inline-flex items-center gap-1 text-sm text-navy-700 hover:underline"><ArrowLeft className="size-4" /> All alerts</Link>
      <PageHeader title={now.titleEn} subtitle={`Alert for ${a.zone.title}`} actions={<div className="flex gap-2"><Badge tone={statusTone(now.level)}>{titleCase(now.level)}</Badge><Badge tone={a.status === 'active' ? 'danger' : 'neutral'}>{titleCase(a.status)}</Badge></div>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Details"><KeyValue items={kv} /></Card>
          <Card title="Notification history">
            <ol className="space-y-4">
              {timeline.map((r) => (
                <li key={r.id} className="border-l-2 border-slate-200 pl-3">
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <Badge tone={r.kind === 'alert' ? 'danger' : r.kind === 'update' ? 'warning' : 'neutral'}>{r.kind === 'alert' ? 'Original alert' : r.kind === 'update' ? 'Update' : 'Cancellation'}</Badge>
                    {formatDateTime(r.issuedAt)} · {r.issuedBy.name} · reached {r.audience.inside} inside, {r.audience.outside} outside
                  </p>
                  <Message record={r} />
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div className="space-y-4">
          {a.delivery && (
            <Card title="Delivery">
              <dl className="grid grid-cols-2 gap-3 text-center">
                {([['Recipients', a.delivery.recipients], ['Read', a.delivery.read], ['Inside zone', a.delivery.inside], ['Districts', a.delivery.outside]] as const).map(([k, v]) => (
                  <div key={k} className="rounded-md bg-slate-50 p-2"><dt className="text-xs text-slate-500">{k}</dt><dd className="text-xl font-semibold text-navy-900 tabular-nums">{v}</dd></div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-slate-500">Delivered as in-app notifications. Push delivery is not available yet.</p>
            </Card>
          )}
          <Card title="Actions">
            {editable ? (
              <div className="flex flex-col gap-2">
                <Button variant="primary" onClick={() => { setDraft(now); setDialog('update'); }}><PencilLine className="size-4" /> Send an update</Button>
                <Button variant="danger" onClick={() => { setCancelType('all_clear'); setCancelMsg({ en: '', ne: '' }); setDialog('cancel'); }}><XCircle className="size-4" /> Cancel alert…</Button>
              </div>
            ) : <p className="text-sm text-slate-600">{a.status === 'active' ? 'Your role can view alerts but not change them.' : `This alert is ${a.status}; it can no longer be updated.`}</p>}
          </Card>
          {zone.data && <Card title="Zone"><MapView zones={[zone.data]} height="14rem" /></Card>}
        </div>
      </div>

      <ConfirmDialog open={dialog === 'update'} title="Send an update" confirmLabel="Send update" tone={draft.level === 'critical' ? 'danger' : 'primary'} canConfirm={updateReady}
        acknowledge={draft.level === 'critical' ? 'I confirm this critical update should be sent now.' : undefined}
        description="Sent alerts are never edited. This sends a new, linked update to everyone already told, plus anyone now inside the zone."
        onConfirm={async () => { refresh(await alertsApi.update(id, updateBody(draft, now))); toast.success('Update sent.'); }} onClose={() => setDialog(null)}>
        <ContentFields value={draft} onChange={setDraft} idPrefix="upd" />
        {sameContent(draft, now) && <p className="text-xs text-slate-500">Change at least one field to send an update.</p>}
        {instructionsCleared && <p role="alert" className="text-xs text-crimson-700">Instructions cannot be removed by an update. Replace them with new text instead.</p>}
      </ConfirmDialog>
      <ConfirmDialog open={dialog === 'cancel'} tone="danger" title="Cancel this alert?" confirmLabel={cancelType === 'all_clear' ? 'Send all-clear' : 'Send correction'} canConfirm={cancelMsgOk}
        description="Everyone the alert reached is told it is cancelled. This cannot be undone."
        reason={{ label: 'Internal reason (audit log)', minLength: 5, placeholder: 'e.g. Water levels have receded below the danger mark.' }}
        onConfirm={async (reason) => { refresh(await alertsApi.cancel(id, { type: cancelType, reason, ...(cancelMsg.en.trim() ? { message: loc(cancelMsg.en, cancelMsg.ne) } : {}) })); toast.success('Alert cancelled.'); }} onClose={() => setDialog(null)}>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">Type</legend>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="cancel-type" checked={cancelType === 'all_clear'} onChange={() => setCancelType('all_clear')} className="mt-1" /><span><strong>All clear</strong> — the danger has passed.</span></label>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="cancel-type" checked={cancelType === 'correction'} onChange={() => setCancelType('correction')} className="mt-1" /><span><strong>Correction</strong> — the alert was wrong or sent in error.</span></label>
        </fieldset>
        <Field label="Message to recipients (English, optional)" htmlFor="cancel-en" hint="A clear default message is used if left empty."><Textarea id="cancel-en" maxLength={500} value={cancelMsg.en} onChange={(e) => setCancelMsg({ ...cancelMsg, en: e.target.value })} /></Field>
        <Field label="Message (नेपाली, optional)" htmlFor="cancel-ne"><Textarea id="cancel-ne" lang="ne" maxLength={500} value={cancelMsg.ne} onChange={(e) => setCancelMsg({ ...cancelMsg, ne: e.target.value })} /></Field>
      </ConfirmDialog>
    </>
  );
}
