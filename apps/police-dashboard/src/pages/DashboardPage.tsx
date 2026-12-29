import { useQuery } from '@tanstack/react-query';
import { Siren } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cases as casesApi, stats as statsApi } from '../api/endpoints';
import type { PoliceStats } from '../api/types';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner, statusTone } from '../components/ui';
import { formatDateTime, titleCase } from '../lib/format';
import { STAGE_OF } from '../lib/workflow';

function StatCard({ label, value, to, accent, hint }: { label: string; value: number; to: string; accent: string; hint?: string }) {
  return (
    <Link to={to} className={`block rounded-lg border bg-white p-4 shadow-sm transition hover:shadow-md ${accent}`} aria-label={`${label}: ${value}`}>
      <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-navy-900 tabular-nums" data-testid={`stat-${label.toLowerCase().replace(/\s+/g, '-')}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Link>
  );
}

function PerDay({ series }: { series: PoliceStats['casesPerDay'] }) {
  const max = Math.max(1, ...series.map((d) => d.count));
  return (
    <figure aria-label="Cases per day, last 14 days">
      <div className="flex h-32 items-end gap-1.5">
        {series.map((d) => (
          <div key={d.date} className="flex flex-1 flex-col items-center justify-end" title={`${d.date}: ${d.count}`}>
            <span className="mb-0.5 text-[10px] text-slate-500">{d.count || ''}</span>
            <div className="w-full rounded-t bg-navy-700" style={{ height: `${(d.count / max) * 100}%`, minHeight: d.count ? 4 : 1, opacity: d.count ? 1 : 0.25 }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex justify-between text-[10px] text-slate-500"><span>{series[0]?.date}</span><span>{series.at(-1)?.date}</span></figcaption>
    </figure>
  );
}

export function DashboardPage() {
  const stats = useQuery({ queryKey: ['stats'], queryFn: () => statsApi.get(), refetchInterval: 30_000 });
  const queue = useQuery({ queryKey: ['cases', 'queue-preview'], queryFn: () => casesApi.list({ open: 'true', limit: 8 }), refetchInterval: 30_000 });
  const s = stats.data;
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Cases for your stations. Refreshes every 30 seconds." />
      {stats.isPending ? <Spinner /> : stats.isError ? <ErrorState error={stats.error} onRetry={() => void stats.refetch()} /> : s && (
        <>
          {s.cases.openSos > 0 && (
            <Link to="/cases?isSos=true&open=true" role="alert" className="mb-4 flex items-center gap-3 rounded-lg border border-crimson-600/40 bg-crimson-50 px-4 py-3 text-crimson-700 hover:bg-crimson-50/70">
              <Siren className="size-5 animate-pulse" aria-hidden /><span className="font-semibold">{s.cases.openSos} open SOS {s.cases.openSos === 1 ? 'call' : 'calls'}</span><span className="text-sm">— open the queue</span>
            </Link>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Total" value={s.cases.total} to="/cases" accent="border-slate-200" />
            <StatCard label="Pending" value={s.cases.pending + s.cases.underVerification} to="/cases?status=new" accent="border-sky-300" hint={`${s.cases.underVerification} under verification`} />
            <StatCard label="Verified" value={s.cases.verified} to="/cases?status=triaged" accent="border-emerald-300" hint="Ready to assign" />
            <StatCard label="Assigned" value={s.cases.assigned} to="/cases?status=assigned" accent="border-indigo-300" />
            <StatCard label="In progress" value={s.cases.inProgress} to="/cases?status=en_route" accent="border-amber-300" />
            <StatCard label="Completed" value={s.cases.completed} to="/cases?status=closed" accent="border-slate-200" hint={s.cases.resolved ? `${s.cases.resolved} awaiting sign-off` : undefined} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Cases per day" className="lg:col-span-2"><PerDay series={s.casesPerDay} /></Card>
            <Card title="Officers" actions={<Link to="/officers" className="text-sm text-navy-700 underline">View all</Link>}>
              <ul className="space-y-3 text-sm">
                <li className="flex justify-between"><span>On duty</span><strong data-testid="officers-on-duty">{s.officers.onDuty} / {s.officers.total}</strong></li>
                <li className="flex justify-between"><span>Available now</span><strong className="text-emerald-700">{s.officers.available}</strong></li>
                <li className="flex justify-between"><span>Rejected cases</span><strong>{s.cases.rejected}</strong></li>
              </ul>
            </Card>
          </div>
        </>
      )}
      <Card title="Open cases, most urgent first" className="mt-4" actions={<Link className="text-sm text-navy-700 underline" to="/cases">Full queue</Link>}>
        {queue.isPending ? <Spinner /> : queue.isError ? <ErrorState error={queue.error} /> : queue.data.items.length === 0 ? <EmptyState title="No open cases" /> : (
          <ul className="divide-y divide-slate-100">
            {queue.data.items.map((c) => (
              <li key={c.id}>
                <Link to={`/cases/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className="font-mono text-xs text-slate-500">{c.caseNumber}</span>
                    {c.isSos && <Badge tone="danger">SOS</Badge>}
                    <span className="ml-2 font-medium">{titleCase(c.category)}</span>
                    <span className="ml-2 text-sm text-slate-600">{c.description.slice(0, 60)}{c.description.length > 60 ? '…' : ''}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-slate-500">{formatDateTime(c.createdAt)}<Badge tone={statusTone(c.priority)}>{titleCase(c.priority)}</Badge><Badge tone={statusTone(c.status)}>{STAGE_OF[c.status]}</Badge></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
