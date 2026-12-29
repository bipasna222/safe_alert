import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GovReport, Zone } from '../../src/api/types';
import { me, mockApi, page, renderApp } from './harness';

afterEach(() => vi.unstubAllGlobals());

const square = { type: 'Polygon' as const, coordinates: [[[85.3, 27.68], [85.34, 27.68], [85.34, 27.72], [85.3, 27.72], [85.3, 27.68]]] };
const report = (over: Partial<GovReport> = {}): GovReport => ({
  id: 'r1'.padEnd(24, '0'), category: 'flood', description: 'River overflowing near the school.', incidentLocation: { type: 'Point', coordinates: [85.32, 27.7] },
  locationSource: 'gps', media: [], status: 'under_review', reporterPseudonym: 'Citizen-7F2A', createdAt: '2026-12-29T03:00:00Z', updatedAt: '2026-12-29T03:00:00Z', timeline: [], ...over,
});
const zone = (over: Partial<Zone> = {}): Zone => ({
  id: 'z1'.padEnd(24, '0'), lineage: 'z1'.padEnd(24, '0'), version: 1, title: 'Bagmati flood zone', hazardType: 'flood', severity: 'high', geometry: square, areaKm2: 17.6,
  status: 'pending_approval', effectiveStatus: 'pending_approval', validFrom: '2026-12-29T06:00:00Z', validUntil: '2099-12-31T06:00:00Z',
  draftedBy: { id: 'u-verifier', name: 'Vik Verifier', role: 'government_verifier' }, evidenceReports: [], createdAt: '2026-12-29T05:00:00Z', updatedAt: '2026-12-29T05:00:00Z', ...over,
});

describe('authentication', () => {
  it('shows the sign-in page without a session', async () => {
    mockApi(null);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'SafeAlert Administration' })).toBeInTheDocument();
  });

  it('refuses police staff and signs them out again', async () => {
    const api = mockApi(null, { 'POST /auth/staff/login': { data: { user: me('police_admin'), tokens: { accessToken: 't', expiresIn: 900 } } } });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Official e-mail'), 'police@example.np');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/for government staff/);
    expect(api.find('POST', '/auth/logout')).toHaveLength(1);
    expect(api.find('POST', '/auth/staff/login')[0]?.body).toMatchObject({ refreshTransport: 'cookie' });
  });

  it('forces a password change before anything else', async () => {
    mockApi(me('government_admin', { mustChangePassword: true }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Set a new password' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});

describe('dashboard and permissions', () => {
  it('shows the report statistics', async () => {
    mockApi(me(), { 'GET /gov/stats': { data: { reports: { total: 42, pending: 7, verified: 20, rejected: 5, resolved: 9, duplicate: 1, cancelled: 0, byStatus: {} }, reportsPerDay: [{ date: '2026-12-29', count: 3 }], zones: { active: 2, pendingApproval: 1, drafts: 0 }, alerts: { active: 1, last24Hours: 2 }, generatedAt: '2026-12-29T00:00:00Z' } } });
    renderApp('/');
    expect(await screen.findByTestId('stat-total')).toHaveTextContent('42');
    expect(screen.getByTestId('stat-pending')).toHaveTextContent('7');
    expect(screen.getByTestId('stat-verified')).toHaveTextContent('20');
    expect(screen.getByTestId('stat-rejected')).toHaveTextContent('5');
    expect(screen.getByTestId('stat-resolved')).toHaveTextContent('9');
  });

  it('hides admin-only areas from verifiers', async () => {
    mockApi(me('government_verifier', { id: 'u-verifier' }));
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByText('Danger zones')).toBeInTheDocument();
    expect(within(nav).queryByText('Audit log')).not.toBeInTheDocument();
  });

  it('shows "not available" for a page the role cannot use', async () => {
    mockApi(me('government_verifier', { id: 'u-verifier' }));
    renderApp('/audit');
    expect(await screen.findByText('Your role does not have access to this page.')).toBeInTheDocument();
  });
});

describe('report verification', () => {
  it('verifies with an internal note after confirmation', async () => {
    const r = report();
    const api = mockApi(me(), { [`GET /gov/reports/${r.id}`]: { data: r }, [`POST /gov/reports/${r.id}/verify`]: { data: { ...r, status: 'verified' } } });
    renderApp(`/reports/${r.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Verify report' }));
    const dialog = await screen.findByRole('dialog', { name: 'Verify this report?' });
    await user.type(within(dialog).getByLabelText(/Verification note/), 'Matches two other reports.');
    await user.click(within(dialog).getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(api.find('POST', `/gov/reports/${r.id}/verify`)).toHaveLength(1));
    expect(api.find('POST', `/gov/reports/${r.id}/verify`)[0]?.body).toEqual({ note: 'Matches two other reports.' });
  });

  it('needs a reason of at least 5 characters to reject, and shows server refusals inline', async () => {
    const r = report();
    mockApi(me(), { [`GET /gov/reports/${r.id}`]: { data: r }, [`POST /gov/reports/${r.id}/reject`]: { status: 409, error: { code: 'INVALID_TRANSITION', message: 'This report was already decided by someone else.' } } });
    renderApp(`/reports/${r.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Reject report' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject report' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason shown/), 'Fake');
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason shown/), ' photo');
    await user.click(confirm);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already decided by someone else');
  });

  it('labels the report location as a point, not an affected area', async () => {
    const r = report();
    mockApi(me(), { [`GET /gov/reports/${r.id}`]: { data: r } });
    renderApp(`/reports/${r.id}`);
    const note = await screen.findByText((_, el) => el?.tagName === 'P' && /only where the citizen said the incident is/.test(el.textContent ?? ''));
    expect(note).toHaveTextContent('It does not mark an affected area');
  });
});

describe('danger zones', () => {
  it('enforces four-eyes: the drafter cannot approve their own zone', async () => {
    const z = zone({ draftedBy: { id: 'u-admin-1', name: 'Asha Admin', role: 'government_admin' } });
    mockApi(me(), { [`GET /gov/zones/${z.id}`]: { data: z } });
    renderApp(`/zones/${z.id}`);
    expect(await screen.findByText(/different/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve and publish/ })).not.toBeInTheDocument();
  });

  it('lets another admin approve only after acknowledging the boundary check', async () => {
    const z = zone();
    const api = mockApi(me(), { [`GET /gov/zones/${z.id}`]: { data: z }, [`POST /gov/zones/${z.id}/approve`]: { data: { ...z, status: 'approved', effectiveStatus: 'approved' } } });
    renderApp(`/zones/${z.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Approve and publish/ }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Approve and publish' });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', `/gov/zones/${z.id}/approve`)).toHaveLength(1));
    expect(api.find('POST', `/gov/zones/${z.id}/approve`)[0]?.body).toEqual({});
  });

  it('verifiers cannot approve', async () => {
    const z = zone({ draftedBy: { id: 'someone-else', name: 'X', role: 'government_admin' } });
    mockApi(me('government_verifier', { id: 'u-verifier' }), { [`GET /gov/zones/${z.id}`]: { data: z } });
    renderApp(`/zones/${z.id}`);
    expect(await screen.findByText('Awaiting approval by a Government Admin.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
  });

  it('blocks lifting while the zone has active alerts', async () => {
    const z = zone({ status: 'approved', effectiveStatus: 'approved' });
    mockApi(me(), { [`GET /gov/zones/${z.id}`]: { data: z }, 'GET /gov/alerts': page([{ id: 'a1', kind: 'alert', level: 'critical', status: 'active', zone: { id: z.id, title: z.title, hazardType: 'flood', severity: 'high' }, title: { en: 'Flood' }, body: { en: 'Move' }, informDistrictCodes: [], issuedBy: { id: 'u', name: 'A' }, issuedAt: '2026-12-29T06:00:00Z', expiresAt: '2099-01-01T00:00:00Z', audience: { inside: 3, outside: 0 } }]) });
    renderApp(`/zones/${z.id}`);
    const user = userEvent.setup();
    await screen.findByText('Flood');
    await user.click(screen.getByRole('button', { name: 'Lift zone' }));
    expect(await screen.findByText(/has 1 active alert/)).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Water levels have receded.');
    expect(within(dialog).getByRole('button', { name: 'Lift zone' })).toBeDisabled();
  });

  it('a new zone cannot be saved until an area is drawn', async () => {
    mockApi(me());
    renderApp('/zones/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Title'), 'Test zone');
    expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled();
    expect(screen.getByText('Draw the affected area on the map.')).toBeInTheDocument();
  });
});

describe('emergency alerts', () => {
  const active = zone({ status: 'approved', effectiveStatus: 'approved' });

  it('targets approved zones only and needs a second confirmation for critical alerts', async () => {
    const api = mockApi(me(), {
      'GET /gov/zones': (c) => (c.query.get('status') === 'active' ? page([active]) : page([])),
      'POST /gov/alerts': (c) => ({ status: 201, data: { id: 'a'.repeat(24), ...(c.body as object), status: 'active', audience: { inside: 12, outside: 3 }, zone: { id: active.id, title: active.title, hazardType: 'flood', severity: 'high' }, issuedBy: { id: 'u', name: 'A' }, issuedAt: '2026-12-29T06:00:00Z', expiresAt: '2099-01-01T00:00:00Z', kind: 'alert', informDistrictCodes: ['KTM'], history: [] } }),
    });
    renderApp(`/alerts?new=1&zone=${active.id}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('option', { name: /Bagmati flood zone/ })).toBeInTheDocument();
    expect(api.find('GET', '/gov/zones').every((c) => c.query.get('status') === 'active')).toBe(true);

    await user.click(screen.getByRole('radio', { name: /Critical/ }));
    await user.type(screen.getByLabelText('Headline (English)'), 'Flood warning');
    await user.type(screen.getByLabelText('Message (English)'), 'Move to higher ground now.');
    await user.type(screen.getByLabelText(/Also inform/), 'ktm');
    await user.click(screen.getByRole('button', { name: /Review and send/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Send a CRITICAL alert?' });
    const send = within(dialog).getByRole('button', { name: 'Send critical alert' });
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(send);
    await waitFor(() => expect(api.find('POST', '/gov/alerts')).toHaveLength(1));
    expect(api.find('POST', '/gov/alerts')[0]?.body).toEqual({ zoneId: active.id, level: 'critical', title: { en: 'Flood warning' }, body: { en: 'Move to higher ground now.' }, informDistrictCodes: ['KTM'], confirm: true });
  });

  it('explains when there is no approved zone to target', async () => {
    mockApi(me());
    renderApp('/alerts?new=1');
    expect(await screen.findByText('No approved zone to target')).toBeInTheDocument();
  });

  it('cancels an alert with an all-clear and a reason', async () => {
    const alert = { id: 'a'.repeat(24), kind: 'alert', level: 'advisory', status: 'active', zone: { id: active.id, title: active.title, hazardType: 'flood', severity: 'high' }, title: { en: 'Heavy rain' }, body: { en: 'Prepare.' }, informDistrictCodes: [], issuedBy: { id: 'u', name: 'A' }, issuedAt: '2026-12-29T06:00:00Z', expiresAt: '2099-01-01T00:00:00Z', audience: { inside: 4, outside: 0 }, history: [], delivery: { recipients: 4, inside: 4, outside: 0, read: 1, channel: 'in_app', push: 'not_implemented' } };
    const api = mockApi(me(), { [`GET /gov/alerts/${alert.id}`]: { data: alert }, [`GET /gov/zones/${active.id}`]: { data: active }, [`POST /gov/alerts/${alert.id}/cancel`]: { data: { ...alert, status: 'cancelled' } } });
    renderApp(`/alerts/${alert.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Cancel alert/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Internal reason/), 'Rain has stopped.');
    await user.click(within(dialog).getByRole('button', { name: 'Send all-clear' }));
    await waitFor(() => expect(api.find('POST', `/gov/alerts/${alert.id}/cancel`)).toHaveLength(1));
    expect(api.find('POST', `/gov/alerts/${alert.id}/cancel`)[0]?.body).toEqual({ type: 'all_clear', reason: 'Rain has stopped.' });
  });
});

describe('audit log', () => {
  it('lists entries and filters by action', async () => {
    const api = mockApi(me(), { 'GET /audit-logs': page([{ id: 'l1', action: 'zone.approve', actor: { id: 'u-admin-2', role: 'government_admin' }, target: { type: 'AffectedArea', id: 'z1'.padEnd(24, '0') }, summary: 'Approved zone', outcome: 'success', createdAt: '2026-12-29T06:00:00Z' }]) });
    renderApp('/audit');
    expect(await screen.findByText('Approved zone')).toBeInTheDocument();
    await userEvent.setup().selectOptions(screen.getByLabelText('Action'), 'zone.approve');
    await waitFor(() => expect(api.find('GET', '/audit-logs').some((c) => c.query.get('action') === 'zone.approve')).toBe(true));
  });
});
