import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { staff as staffApi, stations as stationsApi, type StaffInput } from '../api/endpoints';
import type { Staff } from '../api/types';
import { ROLE_LABEL } from '../auth/permissions';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, Select, Spinner, statusTone } from '../components/ui';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { formatDateTime } from '../lib/format';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const empty = (): StaffInput => ({ role: 'police_officer', email: '', displayName: '', police: { stationIds: [], badgeNumber: '', rank: '' } });

export function newStaffProblems(f: StaffInput): string[] {
  const out: string[] = [];
  if (f.displayName.trim().length < 2) out.push('Enter the person’s full name.');
  if (!EMAIL.test(f.email.trim())) out.push('Enter a valid work e-mail address.');
  if (f.police.badgeNumber.trim().length < 2) out.push('Enter the badge number.');
  if (f.police.stationIds.length === 0) out.push('Choose at least one station.');
  return out;
}

function TemporaryPassword({ value, who, onClose }: { value: string | null; who: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal open={value !== null} title="Temporary password" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p>Give this password to <strong>{who}</strong> in person or over a secure channel. It is shown only once; they must change it at first sign-in.</p>
        <p className="flex items-center justify-between gap-2 rounded-md bg-slate-100 p-3 font-mono text-base" data-testid="temp-password">{value}
          <Button size="sm" onClick={() => void navigator.clipboard?.writeText(value ?? '').then(() => toast.success('Copied.'))}><Copy className="size-4" /> Copy</Button></p>
        <div className="text-right"><Button variant="primary" onClick={onClose}>Done</Button></div>
      </div>
    </Modal>
  );
}

export function StaffPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [role, setRole] = useState('');
  const [form, setForm] = useState<StaffInput | null>(null);
  const [target, setTarget] = useState<{ s: Staff; action: 'disable' | 'enable' | 'reset' } | null>(null);
  const [secret, setSecret] = useState<{ password: string; who: string } | null>(null);
  const stations = useQuery({ queryKey: ['stations'], queryFn: () => stationsApi.list() });
  const list = useInfiniteQuery({
    queryKey: ['staff', role],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => staffApi.list({ ...(role ? { role } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const stationName = (id: string) => stations.data?.items.find((s) => s.id === id)?.name ?? id.slice(-6);
  const refresh = () => { void client.invalidateQueries({ queryKey: ['staff'] }); void client.invalidateQueries({ queryKey: ['officers'] }); };
  const problems = form ? newStaffProblems(form) : [];

  return (
    <>
      <PageHeader title="Staff accounts" subtitle="Create and manage dispatcher and officer accounts for your stations." actions={<Button variant="primary" onClick={() => setForm({ ...empty(), police: { ...empty().police, stationIds: stations.data?.items.length === 1 ? [stations.data.items[0]!.id] : [] } })}><UserPlus className="size-4" /> New account</Button>} />
      <Card className="mb-4">
        <Field label="Role" htmlFor="s-role"><Select id="s-role" className="sm:!w-64" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All</option><option value="police_officer">Police officers</option><option value="dispatcher">Dispatchers</option><option value="police_admin">Police admins</option></Select></Field>
      </Card>
      <Card className="overflow-hidden !p-0">
        {list.isPending ? <Spinner /> : list.isError ? <div className="p-4"><ErrorState error={list.error} /></div> : rows.length === 0 ? <EmptyState title="No accounts" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[50rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Badge · station</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Last sign-in</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5"><span className="font-medium">{s.displayName}</span><span className="block text-xs text-slate-500">{s.email}</span></td>
                    <td className="px-4 py-2.5">{ROLE_LABEL[s.role] ?? s.role}</td>
                    <td className="px-4 py-2.5 text-xs">{s.police ? <><span className="font-mono">{s.police.badgeNumber}</span>{s.police.rank && ` · ${s.police.rank}`}<br />{s.police.stationIds.map(stationName).join(', ')}</> : '—'}</td>
                    <td className="px-4 py-2.5"><Badge tone={statusTone(s.status)}>{s.status}</Badge>{s.mustChangePassword && <span className="block text-xs text-slate-500">Must set password</span>}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{s.lastLoginAt ? formatDateTime(s.lastLoginAt) : 'Never'}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {s.role !== 'police_admin' && <>
                        <Button size="sm" variant="ghost" onClick={() => setTarget({ s, action: 'reset' })}>Reset password</Button>
                        {s.status === 'active' ? <Button size="sm" variant="ghost" className="text-crimson-700" onClick={() => setTarget({ s, action: 'disable' })}>Disable</Button> : <Button size="sm" variant="ghost" onClick={() => setTarget({ s, action: 'enable' })}>Enable</Button>}
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.hasNextPage && <div className="border-t border-slate-100 p-3 text-center"><Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Load more</Button></div>}
      </Card>

      <ConfirmDialog open={form !== null} title="New police account" confirmLabel="Create account" canConfirm={problems.length === 0}
        description="A temporary password is generated; you will see it once."
        onConfirm={async () => {
          if (!form) return;
          const body: StaffInput = { ...form, email: form.email.trim(), displayName: form.displayName.trim(), police: { stationIds: form.police.stationIds, badgeNumber: form.police.badgeNumber.trim(), ...(form.police.rank?.trim() ? { rank: form.police.rank.trim() } : {}) } };
          const { staff, temporaryPassword } = await staffApi.create(body);
          refresh();
          setSecret({ password: temporaryPassword, who: staff.displayName });
        }} onClose={() => setForm(null)}>
        {form && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Role" htmlFor="n-role"><Select id="n-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffInput['role'] })}><option value="police_officer">Police officer</option><option value="dispatcher">Dispatcher</option></Select></Field>
            <Field label="Full name" htmlFor="n-name"><Input id="n-name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Field>
            <Field label="Work e-mail" htmlFor="n-email"><Input id="n-email" type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Badge number" htmlFor="n-badge"><Input id="n-badge" value={form.police.badgeNumber} onChange={(e) => setForm({ ...form, police: { ...form.police, badgeNumber: e.target.value } })} /></Field>
            <Field label="Rank (optional)" htmlFor="n-rank"><Input id="n-rank" value={form.police.rank ?? ''} onChange={(e) => setForm({ ...form, police: { ...form.police, rank: e.target.value } })} /></Field>
            <fieldset className="sm:col-span-2"><legend className="mb-1 text-sm font-medium text-slate-800">Stations</legend>
              <div className="flex flex-wrap gap-3">{stations.data?.items.map((st) => (
                <label key={st.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={form.police.stationIds.includes(st.id)} onChange={(e) => setForm({ ...form, police: { ...form.police, stationIds: e.target.checked ? [...form.police.stationIds, st.id] : form.police.stationIds.filter((x) => x !== st.id) } })} />{st.name}</label>
              ))}</div>
            </fieldset>
            {problems.length > 0 && <ul className="list-disc pl-5 text-xs text-slate-600 sm:col-span-2">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog open={target?.action === 'disable'} tone="danger" title={`Disable ${target?.s.displayName ?? ''}?`} confirmLabel="Disable account"
        description="They are signed out everywhere and cannot sign in. Their case history is kept."
        reason={{ label: 'Reason (audit log)', minLength: 5 }} onConfirm={async (reason) => { await staffApi.setStatus(target!.s.id, 'disabled', reason); refresh(); toast.success('Account disabled.'); }} onClose={() => setTarget(null)} />
      <ConfirmDialog open={target?.action === 'enable'} title={`Re-enable ${target?.s.displayName ?? ''}?`} confirmLabel="Enable account"
        reason={{ label: 'Reason (audit log)', minLength: 5 }} onConfirm={async (reason) => { await staffApi.setStatus(target!.s.id, 'active', reason); refresh(); toast.success('Account enabled.'); }} onClose={() => setTarget(null)} />
      <ConfirmDialog open={target?.action === 'reset'} tone="danger" title={`Reset ${target?.s.displayName ?? ''}’s password?`} confirmLabel="Reset password"
        description="Their current password stops working and they are signed out everywhere. You will see a new temporary password once."
        onConfirm={async () => { const { temporaryPassword } = await staffApi.resetPassword(target!.s.id); setSecret({ password: temporaryPassword, who: target!.s.displayName }); refresh(); }} onClose={() => setTarget(null)} />
      <TemporaryPassword value={secret?.password ?? null} who={secret?.who ?? ''} onClose={() => setSecret(null)} />
    </>
  );
}
