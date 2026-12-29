import { useQuery } from '@tanstack/react-query';
import { Info, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { reports as reportsApi, zones as zonesApi } from '../api/endpoints';
import type { GovReport, Zone, ZoneStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { MapView, STATUS_COLOR, ZONE_COLOR } from '../components/map/MapView';
import { Card, ErrorState, Field, PageHeader, Select, Spinner } from '../components/ui';
import { titleCase } from '../lib/format';
import { CATEGORIES, REPORT_STATUSES } from '../lib/vocabulary';

/** Follows cursors until `max` rows are loaded (the map needs a bounded, not paged, set). */
export async function collect<T>(load: (cursor?: string) => Promise<{ items: T[]; meta: { nextCursor: string | null } }>, max: number): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await load(cursor);
    items.push(...page.items);
    cursor = page.meta.nextCursor ?? undefined;
  } while (cursor && items.length < max);
  return { items: items.slice(0, max), truncated: Boolean(cursor) || items.length > max };
}

const MAX_POINTS = 500;
const ZONE_LAYERS: { status: ZoneStatus; label: string }[] = [
  { status: 'approved', label: 'Approved (published)' },
  { status: 'pending_approval', label: 'Awaiting approval' },
  { status: 'draft', label: 'Drafts' },
  { status: 'expired', label: 'Expired' },
  { status: 'lifted', label: 'Lifted' },
];

export function MapPage() {
  const { can } = useAuth();
  const [days, setDays] = useState('7');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [layers, setLayers] = useState<Set<ZoneStatus>>(() => new Set<ZoneStatus>(['approved', 'pending_approval']));

  const from = useMemo(() => (days ? new Date(Date.now() - Number(days) * 86_400_000).toISOString() : undefined), [days]);
  const reports = useQuery({
    queryKey: ['map', 'reports', { from, status, category }],
    queryFn: () => collect<GovReport>((cursor) => reportsApi.list({ limit: 100, order: 'desc', ...(from ? { from } : {}), ...(status ? { status } : {}), ...(category ? { category } : {}), ...(cursor ? { cursor } : {}) }), MAX_POINTS),
  });
  const zones = useQuery({
    queryKey: ['map', 'zones'],
    queryFn: () => collect<Zone>((cursor) => zonesApi.list({ limit: 100, includeGeometry: true, ...(cursor ? { cursor } : {}) }), 300),
    enabled: can('zone:read'),
  });
  const shownZones = (zones.data?.items ?? []).filter((z) => layers.has(z.effectiveStatus));
  const toggle = (s: ZoneStatus) => setLayers((prev) => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });

  return (
    <>
      <PageHeader
        title="Incident map"
        subtitle="Dots are single points where citizens said an incident is. Shaded shapes are affected areas drawn and approved by officials. One never becomes the other automatically."
        actions={can('zone:draft') ? <Link to="/zones/new" className="inline-flex items-center gap-2 rounded-md bg-navy-800 px-4 py-2 text-sm font-medium text-white hover:bg-navy-700"><Plus className="size-4" /> Draw affected area</Link> : undefined}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_18rem]">
        <div className="min-w-0">
          {reports.isError ? <ErrorState error={reports.error} onRetry={() => void reports.refetch()} /> : reports.isPending ? <Spinner label="Loading reports…" /> : (
            <MapView reports={reports.data.items} zones={shownZones} height="min(70vh, 44rem)" />
          )}
          {reports.data?.truncated && <p className="mt-2 text-xs text-amber-800">Showing the newest {MAX_POINTS} reports only. Narrow the filters to see others.</p>}
        </div>
        <div className="space-y-4">
          <Card title="Reports">
            <div className="space-y-3">
              <Field label="Reported in" htmlFor="m-days"><Select id="m-days" value={days} onChange={(e) => setDays(e.target.value)}><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="">Any time</option></Select></Field>
              <Field label="Status" htmlFor="m-status"><Select id="m-status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{REPORT_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
              <Field label="Category" htmlFor="m-cat"><Select id="m-cat" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All</option>{CATEGORIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
              <p className="text-xs text-slate-500" aria-live="polite">{reports.data ? `${reports.data.items.length} report point${reports.data.items.length === 1 ? '' : 's'} shown` : ''}</p>
            </div>
          </Card>
          {can('zone:read') && (
            <Card title="Affected areas">
              {zones.isError ? <ErrorState error={zones.error} /> : (
                <fieldset className="space-y-2">
                  <legend className="sr-only">Zone layers</legend>
                  {ZONE_LAYERS.map(({ status: s, label }) => (
                    <label key={s} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4" checked={layers.has(s)} onChange={() => toggle(s)} />
                      <span className="inline-block size-3 rounded-sm" style={{ background: ZONE_COLOR[s] }} aria-hidden /> {label}
                      <span className="ml-auto text-xs text-slate-500">{zones.data?.items.filter((z) => z.effectiveStatus === s).length ?? '…'}</span>
                    </label>
                  ))}
                </fieldset>
              )}
            </Card>
          )}
          <Card title="Legend">
            <ul className="space-y-1.5 text-sm">
              {(['submitted', 'under_review', 'verified', 'resolved', 'rejected'] as const).map((s) => (
                <li key={s} className="flex items-center gap-2"><span className="sa-pin inline-block !size-3" style={{ background: STATUS_COLOR[s] }} aria-hidden /> {titleCase(s)} report</li>
              ))}
            </ul>
            <p className="mt-3 flex gap-1.5 text-xs text-slate-600"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Only approved areas can be targeted by emergency alerts.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
