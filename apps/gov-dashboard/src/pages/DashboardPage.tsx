import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { reports as reportsApi, stats as statsApi } from '../api/endpoints';
import type { Stats } from '../api/types';
import { formatDateTime, titleCase } from '../lib/format';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner, statusTone } from '../components/ui';

function StatCard({ label, value, to, tone, hint }: { label: string; value: number; to: string; tone: string; hint?: string }) {
  return (
    <Link to={to} className={`block rounded-lg border bg-white p-4 shadow-sm transition hover:shadow-md ${tone}`} aria-label={`${label}: ${value}`}>
      <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-navy-900" data-testid={`stat-${label.toLowerCase()}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Link>
  );
}

function PerDayChart({ series }: { series: Stats['reportsPerDay'] }) {
  const max = Math.max(1, ...series.map((d) => d.count));
  return (
    <figure aria-label="Reports per day, last 14 days">
      <div className="flex h-36 items-end gap-1.5">
        {series.map((d) => (
          <div key={d.date} className="flex flex-1 flex-col items-center justify-end" title={`${d.date}: ${d.count}`}>
            <span className="mb-0.5 text-[10px] text-slate-500">{d.count || ''}</span>
            <div className="w-full rounded-t bg-navy-700" style={{ height: `${(d.count / max) * 100}%`, minHeight: d.count ? 4 : 1, opacity: d.count ? 1 : 0.25 }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex justify-between text-[10px] text-slate-500"><span>{series[0]?.date}</span><span>{series[series.length - 1]?.date}</span></figcaption>
    </figure>
  );
}

export function DashboardPage() {
  const stats = useQuery({ queryKey: ['stats'], queryFn: statsApi.get, refetchInterval: 60_000 });
  const recent = useQuery({ queryKey: ['reports', 'recent'], queryFn: () => reportsApi.list({ order: 'desc', limit: 6 }) });
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Disaster reporting at a glance. Numbers are counts only." />
      {stats.isPending ? <Spinner /> : stats.isError ? <ErrorState error={stats.error} onRetry={() => void stats.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatCard label="Total" value={stats.data.reports.total} to="/reports" tone="border-slate-200" />
            <StatCard label="Pending" value={stats.data.reports.pending} to="/reports?status=submitted" tone="border-amber-300" hint="New, under review or awaiting information" />
            <StatCard label="Verified" value={stats.data.reports.verified} to="/reports?status=verified" tone="border-emerald-300" />
            <StatCard label="Rejected" value={stats.data.reports.rejected} to="/reports?status=rejected" tone="border-slate-200" />
            <StatCard label="Resolved" value={stats.data.reports.resolved} to="/reports?status=resolved" tone="border-slate-200" />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Reports per day" className="lg:col-span-2"><PerDayChart series={stats.data.reportsPerDay} /></Card>
            <Card title="Zones and alerts">
              <ul className="space-y-3 text-sm">
                <li className="flex justify-between"><Link className="text-navy-700 underline" to="/zones?status=active">Active danger zones</Link><strong>{stats.data.zones.active}</strong></li>
                <li className="flex justify-between"><Link className="text-navy-700 underline" to="/zones?status=pending_approval">Awaiting approval</Link><strong>{stats.data.zones.pendingApproval}</strong></li>
                <li className="flex justify-between"><span>Draft zones</span><strong>{stats.data.zones.drafts}</strong></li>
                <li className="flex justify-between"><Link className="text-navy-700 underline" to="/alerts?status=active">Active alerts</Link><strong>{stats.data.alerts.active}</strong></li>
                <li className="flex justify-between"><span>Alerts in the last 24 h</span><strong>{stats.data.alerts.last24Hours}</strong></li>
              </ul>
            </Card>
          </div>
        </>
      )}
      <Card title="Recent reports" className="mt-4" actions={<Link className="text-sm text-navy-700 underline" to="/reports">View all</Link>}>
        {recent.isPending ? <Spinner /> : recent.isError ? <ErrorState error={recent.error} onRetry={() => void recent.refetch()} /> : recent.data.items.length === 0 ? <EmptyState title="No reports yet" hint="Reports submitted by citizens will appear here." /> : (
          <ul className="divide-y divide-slate-100">
            {recent.data.items.map((r) => (
              <li key={r.id}>
                <Link to={`/reports/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:bg-slate-50">
                  <span className="min-w-0"><span className="font-medium">{titleCase(r.category)}</span><span className="ml-2 text-sm text-slate-600">{r.description.slice(0, 70)}{r.description.length > 70 ? '…' : ''}</span></span>
                  <span className="flex items-center gap-3 text-xs text-slate-500">{formatDateTime(r.createdAt)}<Badge tone={statusTone(r.status)}>{titleCase(r.status)}</Badge></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
