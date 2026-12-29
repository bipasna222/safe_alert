import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LocateFixed, LocateOff, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { cases as casesApi, officers as officersApi } from '../api/endpoints';
import type { Officer } from '../api/types';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Spinner, statusTone } from '../components/ui';
import { ConfirmDialog } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, titleCase } from '../lib/format';
import { distanceMeters, estimateArrival, formatDistance, formatDuration, type LngLat } from '../lib/geo';
import { STATUS_LABEL } from '../lib/workflow';
import { useLocationSharing, type SharingState } from '../lib/useLocationSharing';

const SHARING_TEXT: Record<SharingState, string> = {
  off: 'Not sharing. Dispatchers cannot see where you are.',
  requesting: 'Waiting for your device’s permission and a first position…',
  sharing: 'Sharing your position with your station’s dispatchers.',
  denied: 'Your browser blocked location access. Allow it in the site settings to share.',
  unavailable: 'This device cannot report a location.',
  error: 'Could not get or send your position. Retrying…',
};

const SHARING_KEY = 'safealert.police.shareLocation';

export function MyAssignmentsPage() {
  const client = useQueryClient();
  const toast = useToast();
  const duty = useQuery({ queryKey: ['me', 'duty'], queryFn: () => officersApi.myDuty() });
  const mine = useQuery({ queryKey: ['mine'], queryFn: () => casesApi.mine(), refetchInterval: 15_000 });
  const [share, setShare] = useState(() => sessionStorage.getItem(SHARING_KEY) === 'on');
  const [dialog, setDialog] = useState<null | Officer['dutyStatus'] | 'share'>(null);
  const onDuty = duty.data?.dutyStatus === 'on_duty';

  const setDuty = useMutation({
    mutationFn: (status: Officer['dutyStatus']) => officersApi.setDuty(status),
    onSuccess: (officer) => client.setQueryData(['me', 'duty'], officer),
  });
  const sharing = useLocationSharing(share && onDuty, async (location) => client.setQueryData(['me', 'duty'], await officersApi.setDuty('on_duty', location)));
  const toggleShare = (on: boolean) => {
    setShare(on);
    sessionStorage.setItem(SHARING_KEY, on ? 'on' : 'off');
  };

  const active = (mine.data?.items ?? []).filter((m) => m.assignment.status === 'assigned' || m.assignment.status === 'acknowledged');
  const here = duty.data?.lastLocation?.coordinates as LngLat | undefined;

  return (
    <>
      <PageHeader title="My assignments" subtitle="Your cases, duty status and location sharing." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Duty and location" className="lg:order-2">
          {duty.isPending ? <Spinner /> : duty.isError ? <ErrorState error={duty.error} onRetry={() => void duty.refetch()} /> : (
            <div className="space-y-4 text-sm">
              <p className="flex items-center justify-between">Status <Badge tone={statusTone(duty.data.dutyStatus)}>{titleCase(duty.data.dutyStatus)}</Badge></p>
              <div className="flex flex-wrap gap-2">
                {onDuty ? <Button variant="secondary" onClick={() => setDialog('off_duty')}>End shift (go off duty)</Button> : <Button variant="primary" onClick={() => setDialog('on_duty')}>Start shift (go on duty)</Button>}
              </div>
              <div className="rounded-md border border-slate-200 p-3">
                <p className="mb-2 flex items-center gap-2 font-medium">{sharing.state === 'sharing' ? <LocateFixed className="size-4 text-emerald-700" aria-hidden /> : <LocateOff className="size-4 text-slate-500" aria-hidden />} Location sharing</p>
                <p className="mb-2 text-slate-600" role="status">{onDuty ? SHARING_TEXT[sharing.state] : 'Only possible while you are on duty. Going off duty erases your stored position.'}</p>
                {sharing.lastSentAt && share && onDuty && <p className="mb-2 text-xs text-slate-500">Last sent {new Date(sharing.lastSentAt).toLocaleTimeString()}{sharing.accuracy ? ` · ±${Math.round(sharing.accuracy)} m` : ''}</p>}
                {onDuty && (share ? <Button size="sm" onClick={() => toggleShare(false)}>Stop sharing</Button> : <Button size="sm" variant="primary" onClick={() => setDialog('share')}>Share my location</Button>)}
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {active.some((m) => m.assignment.status === 'assigned') && (
            <p role="alert" className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><ShieldAlert className="size-4" aria-hidden /> You have a new assignment. Open it and acknowledge or decline.</p>
          )}
          <Card title={`Active (${active.length})`}>
            {mine.isPending ? <Spinner /> : mine.isError ? <ErrorState error={mine.error} /> : active.length === 0 ? <EmptyState title="No active assignments" hint={onDuty ? 'You will be notified when a dispatcher assigns you.' : 'Go on duty to receive assignments.'} /> : (
              <ul className="divide-y divide-slate-100">
                {active.map(({ assignment: a, case: c }) => {
                  const m = here ? distanceMeters(here, c.incidentLocation.coordinates as LngLat) : undefined;
                  return (
                    <li key={a.id}>
                      <Link to={`/cases/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-slate-50">
                        <span>
                          <span className="font-mono text-xs text-slate-500">{c.caseNumber}</span>{c.isSos && <Badge tone="danger">SOS</Badge>}
                          <span className="ml-2 font-medium">{titleCase(c.category)}</span>
                          <span className="block text-sm text-slate-600">{c.description.slice(0, 90)}</span>
                          <span className="text-xs text-slate-500">{titleCase(a.role)} · assigned {formatDateTime(a.assignedAt)}{m !== undefined && ` · ${formatDistance(m)} away, ≈ ${formatDuration(estimateArrival(m).seconds)}`}</span>
                        </span>
                        <span className="flex gap-1.5"><Badge tone={statusTone(c.priority)}>{titleCase(c.priority)}</Badge><Badge tone={statusTone(a.status === 'assigned' ? 'assigned' : c.status)}>{a.status === 'assigned' ? 'Needs acknowledgement' : STATUS_LABEL[c.status]}</Badge></span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title="Recent">
            {(mine.data?.items ?? []).filter((m) => !active.includes(m)).length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {mine.data?.items.filter((m) => !active.includes(m)).map(({ assignment: a, case: c }) => (
                  <li key={a.id} className="flex justify-between gap-2 py-2"><Link className="text-navy-800 hover:underline" to={`/cases/${c.id}`}>{c.caseNumber} · {titleCase(c.category)}</Link><Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge></li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <ConfirmDialog open={dialog === 'on_duty'} title="Start your shift?" description="You become available for assignment at your stations." confirmLabel="Go on duty" onConfirm={() => setDuty.mutateAsync('on_duty').then(() => toast.success('You are on duty.'))} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'off_duty'} title="End your shift?" description="Your stored position is erased and location sharing stops. You cannot go off duty while you hold active cases." confirmLabel="Go off duty"
        onConfirm={async () => { await setDuty.mutateAsync('off_duty'); toggleShare(false); toast.success('You are off duty.'); }} onClose={() => setDialog(null)} />
      <ConfirmDialog open={dialog === 'share'} title="Share your location while on duty" confirmLabel="Start sharing" acknowledge="I consent to sharing my device location with my station’s dispatchers while I am on duty."
        description={<ul className="list-disc space-y-1 pl-5"><li>Your position is sent about every 15 seconds while you move, and once a minute when still.</li><li>Only dispatchers and police admins of your own stations can see it, and only to choose and track responders.</li><li>Only your latest position is kept — no route history — and it is erased when you go off duty.</li><li>You can stop sharing at any time here.</li></ul>}
        onConfirm={async () => toggleShare(true)} onClose={() => setDialog(null)} />
    </>
  );
}
