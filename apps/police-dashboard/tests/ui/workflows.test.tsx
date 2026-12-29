import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tracking } from '../../src/api/types';
import { me, mockApi, officer, page, policeCase, renderApp, stats } from './harness';

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const dialog = () => screen.getByRole('dialog');

describe('authentication and access', () => {
  it('shows the police sign-in page without a session', async () => {
    mockApi(null);
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'SafeAlert Police' })).toBeInTheDocument();
    expect(screen.getByText(/Authorised police personnel only/)).toBeInTheDocument();
  });

  it('refuses government staff and signs them out again', async () => {
    const api = mockApi(null, { 'POST /auth/staff/login': { data: { user: me('government_admin'), tokens: { accessToken: 't', expiresIn: 900 } } } });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Official e-mail'), 'gov@example.np');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/for police staff only/);
    expect(api.find('POST', '/auth/logout')).toHaveLength(1);
    expect(api.find('POST', '/auth/staff/login')[0]?.body).toMatchObject({ refreshTransport: 'cookie' });
  });

  it('forces a password change before anything else', async () => {
    mockApi(me('dispatcher', { mustChangePassword: true }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Set a new password' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows each role only its own pages', async () => {
    mockApi(me('police_officer'));
    const { unmount } = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'My assignments' })).toBeInTheDocument(); // officers land on their work
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByText('Dashboard')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Officers')).not.toBeInTheDocument();
    unmount();

    mockApi(me('dispatcher'));
    const second = renderApp('/staff');
    expect(await screen.findByText('Your role does not have access to this page.')).toBeInTheDocument();
    const nav2 = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav2).getByText('Officers')).toBeInTheDocument();
    expect(within(nav2).queryByText('Audit log')).not.toBeInTheDocument();
    expect(within(nav2).queryByText('Staff accounts')).not.toBeInTheDocument();
    second.unmount();

    mockApi(me('police_admin'));
    renderApp('/');
    const nav3 = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav3).getByText('Audit log')).toBeInTheDocument();
    expect(within(nav3).getByText('Staff accounts')).toBeInTheDocument();
  });
});

describe('dashboard', () => {
  it('shows the requested case counts and open SOS calls', async () => {
    mockApi(me(), { 'GET /police/stats': { data: stats({ total: 30, pending: 4, underVerification: 2, verified: 3, assigned: 5, inProgress: 6, completed: 9, resolved: 1, openSos: 2 }) } });
    renderApp('/');
    expect(await screen.findByTestId('stat-total')).toHaveTextContent('30');
    expect(screen.getByTestId('stat-pending')).toHaveTextContent('6');
    expect(screen.getByText('2 under verification')).toBeInTheDocument();
    expect(screen.getByTestId('stat-verified')).toHaveTextContent('3');
    expect(screen.getByTestId('stat-assigned')).toHaveTextContent('5');
    expect(screen.getByTestId('stat-in-progress')).toHaveTextContent('6');
    expect(screen.getByTestId('stat-completed')).toHaveTextContent('9');
    expect(screen.getByRole('alert')).toHaveTextContent('2 open SOS calls');
    expect(screen.getByTestId('officers-on-duty')).toHaveTextContent('3 / 4');
  });
});

describe('verification', () => {
  it('starts verification, then verifies with a priority, and never offers assignment before that', async () => {
    let current = policeCase();
    const api = mockApi(me(), {
      'GET /police/cases/case-1': () => ({ data: current }),
      'POST /police/cases/case-1/start-verification': () => ({ data: (current = policeCase({ status: 'under_verification' })) }),
      'POST /police/cases/case-1/triage': () => ({ data: (current = policeCase({ status: 'triaged', priority: 'high' })) }),
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Theft · PC-2026-000042' });
    expect(screen.getByRole('list', { name: 'Case workflow' })).toHaveTextContent('PendingUnder verificationVerifiedAssignedIn progressCompleted');
    expect(screen.queryByRole('button', { name: 'Assign officer' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start verification' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Start verification' }));
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/start-verification')).toHaveLength(1));

    await user.click(await screen.findByRole('button', { name: 'Verify case' }));
    await user.selectOptions(within(dialog()).getByLabelText('Priority'), 'high');
    await user.type(within(dialog()).getByLabelText(/Verification note/), 'Called the reporter; confirmed.');
    await user.click(within(dialog()).getByRole('button', { name: 'Verify case' }));
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/triage')[0]?.body).toEqual({ priority: 'high', note: 'Called the reporter; confirmed.' }));
    expect(await screen.findByRole('button', { name: 'Assign officer' })).toBeInTheDocument();
  });

  it('cannot reject without a reason for the reporter', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'under_verification' }) },
      'POST /police/cases/case-1/reject': { data: policeCase({ status: 'rejected' }) },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Reject case' }));
    const confirm = within(dialog()).getByRole('button', { name: 'Reject case' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog()).getByLabelText('Reason (shown to the reporter)'), 'Dup');
    expect(confirm).toBeDisabled();
    await user.type(within(dialog()).getByLabelText('Reason (shown to the reporter)'), 'licate of PC-41.');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/reject')[0]?.body).toEqual({ reason: 'Duplicate of PC-41.' }));
  });

  it('lets an SOS be dispatched immediately', async () => {
    mockApi(me(), { 'GET /police/cases/case-1': { data: policeCase({ isSos: true, priority: 'critical', category: 'other' }) } });
    renderApp('/cases/case-1');
    expect(await screen.findByRole('button', { name: 'Dispatch officer now (SOS)' })).toBeInTheDocument();
  });
});

describe('assignment', () => {
  it('lists on-duty officers by availability and distance, and assigns the chosen one', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'triaged' }) },
      'GET /police/officers': page([
        officer({ id: 'far', displayName: 'Far Officer', badgeNumber: 'NP-2', lastLocation: { type: 'Point', coordinates: [85.3249, 27.6727] }, lastLocationAt: new Date().toISOString() }),
        officer({ id: 'near', displayName: 'Near Officer', badgeNumber: 'NP-1', lastLocation: { type: 'Point', coordinates: [85.3106, 27.7154] }, lastLocationAt: new Date().toISOString() }),
        officer({ id: 'busy', displayName: 'Busy Officer', badgeNumber: 'NP-3', available: false, activeAssignments: 1 }),
      ]),
      'POST /police/cases/case-1/assign': { data: policeCase({ status: 'assigned' }) },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Assign officer' }));
    const options = await within(dialog()).findAllByRole('radio');
    const labels = options.map((o) => o.closest('label')?.textContent ?? '');
    expect(labels[0]).toMatch(/Near Officer.*Available.*100 m/);
    expect(labels[1]).toMatch(/Far Officer.*5\.0 km/);
    expect(labels[2]).toMatch(/Busy Officer.*Busy · 1 active.*no position/);
    expect(api.find('GET', '/police/officers')[0]?.query.get('dutyStatus')).toBe('on_duty');

    const confirm = within(dialog()).getByRole('button', { name: 'Assign officer' });
    expect(confirm).toBeDisabled();
    await user.click(options[0] as HTMLElement);
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/assign')[0]?.body).toEqual({ officerId: 'near', role: 'primary' }));
  });

  it('requires a reason to reassign', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'acknowledged', assignments: [{ id: 'a1', officerId: 'officer-1', officerName: 'Hari Karki', role: 'primary', status: 'acknowledged', assignedAt: '2026-12-29T04:05:00Z' }] }) },
      'GET /police/cases/case-1/tracking': { status: 200, data: { caseId: 'case-1', caseNumber: 'PC', caseStatus: 'acknowledged', incidentLocation: policeCase().incidentLocation, officers: [], policy: 'p', retrievedAt: new Date().toISOString() } },
      'GET /police/officers': page([officer({ id: 'officer-1' }), officer({ id: 'o2', displayName: 'Sita Rai', badgeNumber: 'NP-9' })]),
      'POST /police/cases/case-1/reassign': { data: policeCase({ status: 'assigned' }) },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Reassign primary officer' }));
    const radios = await within(dialog()).findAllByRole('radio');
    expect(radios).toHaveLength(1); // the current officer is not offered
    await user.click(radios[0] as HTMLElement);
    const confirm = within(dialog()).getByRole('button', { name: 'Reassign' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog()).getByLabelText(/Reason/), 'Vehicle broke down.');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/reassign')[0]?.body).toEqual({ officerId: 'o2', reason: 'Vehicle broke down.' }));
  });
});

describe('live tracking', () => {
  const tracking = (over: Partial<Tracking['officers'][number]>[]): Tracking => ({
    caseId: 'case-1', caseNumber: 'PC-2026-000042', caseStatus: 'en_route', incidentLocation: policeCase().incidentLocation, retrievedAt: new Date().toISOString(),
    policy: 'Positions are shown only for officers on an active assignment to this case, while they are on duty.',
    officers: over.map((o, i) => ({ officerId: `o${i}`, displayName: `Officer ${i}`, badgeNumber: `NP-${i}`, role: i === 0 ? 'primary' : 'support', assignmentStatus: 'acknowledged', dutyStatus: 'on_duty', stale: false, ...o })),
  });

  it('shows the assigned officer’s distance and estimated arrival, with the tracking policy', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'en_route' }) },
      'GET /police/cases/case-1/tracking': { data: tracking([{ location: { type: 'Point', coordinates: [85.3249, 27.6727] }, locationAgeSeconds: 12 }, { stale: true }]) },
    });
    renderApp('/cases/case-1');
    const primary = await screen.findByTestId('tracked-o0');
    expect(primary).toHaveTextContent('5.0 km straight line');
    expect(within(primary).getByTestId('eta')).toHaveTextContent(/ETA ≈ 13 min \(6\.7 km estimated road\)/);
    expect(primary).toHaveTextContent('position 12 s ago');
    expect(screen.getByTestId('tracked-o1')).toHaveTextContent('No position: the officer is not sharing a location.');
    expect(screen.getByText(/only for officers on an active assignment/)).toHaveTextContent('straight-line estimates');
    expect(api.find('GET', '/police/cases/case-1/tracking')).toHaveLength(1);
  });

  it('flags an out-of-date position', async () => {
    mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'on_scene' }) },
      'GET /police/cases/case-1/tracking': { data: tracking([{ location: { type: 'Point', coordinates: [85.31, 27.715] }, locationAgeSeconds: 900, stale: true }]) },
    });
    renderApp('/cases/case-1');
    expect(await screen.findByTestId('tracked-o0')).toHaveTextContent('Position is out of date');
  });

  it('does not ask for positions before the case is assigned', async () => {
    const api = mockApi(me(), { 'GET /police/cases/case-1': { data: policeCase({ status: 'triaged' }) } });
    renderApp('/cases/case-1');
    expect(await screen.findByText(/Officer positions appear here only while the case is actively assigned/)).toBeInTheDocument();
    expect(api.find('GET', '/police/cases/case-1/tracking')).toHaveLength(0);
  });
});

describe('officer field work', () => {
  const mine = (status: 'assigned' | 'acknowledged', caseStatus: 'assigned' | 'acknowledged' | 'on_scene') =>
    policeCase({ status: caseStatus, assignments: [{ id: 'a1', officerId: 'officer-1', officerName: 'Hari Karki', role: 'primary', status, assignedAt: '2026-12-29T04:05:00Z' }] });

  it('acknowledges an assignment', async () => {
    let current = mine('assigned', 'assigned');
    const api = mockApi(me('police_officer'), {
      'GET /police/cases/case-1': () => ({ data: current }),
      'POST /police/cases/case-1/acknowledge': () => ({ data: (current = mine('acknowledged', 'acknowledged')) }),
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Decline assignment' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Acknowledge assignment' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/acknowledge')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'I am en route' })).toBeInTheDocument();
    expect(api.find('GET', '/police/cases/case-1/tracking')).toHaveLength(0); // officers have no tracking permission
    expect(screen.queryByLabelText('Note visibility')).not.toBeInTheDocument(); // officers write internal notes only
  });

  it('resolves with an outcome and a required summary', async () => {
    const api = mockApi(me('police_officer'), {
      'GET /police/cases/case-1': { data: mine('acknowledged', 'on_scene') },
      'POST /police/cases/case-1/resolve': { data: policeCase({ status: 'resolved' }) },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Resolve case' }));
    await user.selectOptions(within(dialog()).getByLabelText('Outcome'), 'referred_to_other_agency');
    const confirm = within(dialog()).getByRole('button', { name: 'Resolve case' });
    await user.type(within(dialog()).getByLabelText('Resolution summary'), 'Too short');
    expect(confirm).toBeDisabled();
    await user.type(within(dialog()).getByLabelText('Resolution summary'), '. Handed to traffic police.');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/resolve')[0]?.body).toEqual({ outcomeCode: 'referred_to_other_agency', note: 'Too short. Handed to traffic police.' }));
  });
});

describe('completion', () => {
  it('shows the resolution summary and requires the dispatcher to confirm they reviewed it', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': {
        data: policeCase({
          status: 'resolved', outcomeCode: 'resolved_on_scene', resolvedAt: '2026-12-29T05:00:00Z',
          timeline: [
            { id: 't1', type: 'status_change', fromStatus: 'on_scene', toStatus: 'resolved', note: 'Resolved', visibility: 'reporter', createdAt: '2026-12-29T05:00:00Z' },
            { id: 't2', type: 'note', note: 'Bike recovered two streets away; returned to owner.', visibility: 'internal', createdAt: '2026-12-29T05:00:01Z' },
          ],
        }),
      },
      'POST /police/cases/case-1/close': { data: policeCase({ status: 'closed' }) },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    const summary = await screen.findByText('Resolution summary');
    expect(summary.closest('section, div')?.parentElement).toHaveTextContent('Bike recovered two streets away');
    await user.click(screen.getByRole('button', { name: 'Mark completed' }));
    expect(dialog()).toHaveTextContent('Bike recovered two streets away');
    const confirm = within(dialog()).getByRole('button', { name: 'Mark completed' });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog()).getByRole('checkbox'));
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/close')[0]?.body).toEqual({}));
  });

  it('adds investigation notes, internal by default', async () => {
    const api = mockApi(me(), {
      'GET /police/cases/case-1': { data: policeCase({ status: 'triaged' }) },
      'POST /police/cases/case-1/notes': { status: 201, data: {} },
    });
    renderApp('/cases/case-1');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add an investigation note'), 'CCTV requested from the bank.');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(api.find('POST', '/police/cases/case-1/notes')[0]?.body).toEqual({ text: 'CCTV requested from the bank.', visibility: 'internal' }));
  });
});

describe('duty and location sharing', () => {
  it('goes on duty, and shares location only after explicit consent', async () => {
    let duty = officer({ dutyStatus: 'off_duty', available: false });
    const api = mockApi(me('police_officer'), {
      'GET /police/me/duty': () => ({ data: duty }),
      'PUT /police/me/duty': (call) => {
        const body = call.body as { dutyStatus: 'on_duty'; location?: { longitude: number; latitude: number } };
        duty = officer({ dutyStatus: body.dutyStatus, ...(body.location ? { lastLocation: { type: 'Point', coordinates: [body.location.longitude, body.location.latitude] }, lastLocationAt: new Date().toISOString() } : {}) });
        return { data: duty };
      },
    });
    const watchPosition = vi.fn((ok: PositionCallback) => {
      ok({ coords: { longitude: 85.31, latitude: 27.71, accuracy: 9 } } as GeolocationPosition);
      return 7;
    });
    const clearWatch = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { geolocation: { watchPosition, clearWatch } }));

    renderApp('/my');
    const user = userEvent.setup();
    expect(await screen.findByText(/Only possible while you are on duty/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start shift (go on duty)' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Go on duty' }));
    await waitFor(() => expect(api.find('PUT', '/police/me/duty')[0]?.body).toEqual({ dutyStatus: 'on_duty' }));
    expect(watchPosition).not.toHaveBeenCalled(); // on duty alone does not share

    await user.click(await screen.findByRole('button', { name: 'Share my location' }));
    const start = within(dialog()).getByRole('button', { name: 'Start sharing' });
    expect(start).toBeDisabled();
    await user.click(within(dialog()).getByRole('checkbox'));
    await user.click(start);
    await waitFor(() => expect(api.find('PUT', '/police/me/duty')[1]?.body).toEqual({ dutyStatus: 'on_duty', location: { longitude: 85.31, latitude: 27.71, accuracyMeters: 9 } }));
    expect(await screen.findByText('Sharing your position with your station’s dispatchers.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stop sharing' }));
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it('keeps sharing while the officer works on a case page, and shows that it is on', async () => {
    sessionStorage.setItem('safealert.police.shareLocation', 'on:officer-1'); // consent given earlier in this tab
    const api = mockApi(me('police_officer'), {
      'GET /police/me/duty': { data: officer() },
      'PUT /police/me/duty': { data: officer() },
      'GET /police/cases/case-1': { data: policeCase({ status: 'en_route', assignments: [{ id: 'a1', officerId: 'officer-1', role: 'primary', status: 'acknowledged', assignedAt: '' }] }) },
    });
    const watchPosition = vi.fn((ok: PositionCallback) => {
      ok({ coords: { longitude: 85.312, latitude: 27.712, accuracy: 15 } } as GeolocationPosition);
      return 3;
    });
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { geolocation: { watchPosition, clearWatch: vi.fn() } }));
    renderApp('/cases/case-1');
    await waitFor(() => expect(api.find('PUT', '/police/me/duty')[0]?.body).toEqual({ dutyStatus: 'on_duty', location: { longitude: 85.312, latitude: 27.712, accuracyMeters: 15 } }));
    expect(await screen.findByText('Sharing location')).toBeInTheDocument();
  });

  it('never shares for a different officer signing in on the same tab', async () => {
    sessionStorage.setItem('safealert.police.shareLocation', 'on:someone-else');
    mockApi(me('police_officer'), { 'GET /police/me/duty': { data: officer() } });
    const watchPosition = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { geolocation: { watchPosition, clearWatch: vi.fn() } }));
    renderApp('/my');
    expect(await screen.findByRole('button', { name: 'Share my location' })).toBeInTheDocument();
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('shows the server’s refusal to go off duty with active cases', async () => {
    mockApi(me('police_officer'), {
      'GET /police/me/duty': { data: officer() },
      'PUT /police/me/duty': { status: 409, error: { code: 'HAS_ACTIVE_ASSIGNMENTS', message: 'Hand over or finish your active cases before going off duty' } },
    });
    renderApp('/my');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'End shift (go off duty)' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Go off duty' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Hand over or finish your active cases');
  });
});

describe('officer management', () => {
  it('creates an officer account and shows the temporary password once', async () => {
    const api = mockApi(me('police_admin'), {
      'POST /staff': { status: 201, data: { staff: { id: 's1', role: 'police_officer', displayName: 'Sita Rai', email: 'sita@police.np', status: 'active', mustChangePassword: true, createdAt: '' }, temporaryPassword: 'Xk7mQ2pRvN9sTwBd' } },
    });
    renderApp('/staff');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New account' }));
    const d = dialog();
    const create = within(d).getByRole('button', { name: 'Create account' });
    expect(create).toBeDisabled();
    await user.type(within(d).getByLabelText('Full name'), 'Sita Rai');
    await user.type(within(d).getByLabelText('Work e-mail'), 'sita@police.np');
    await user.type(within(d).getByLabelText('Badge number'), 'NP-30001');
    await user.type(within(d).getByLabelText('Rank (optional)'), 'Constable');
    await waitFor(() => expect(within(d).getByLabelText('Bagbazar')).toBeChecked()); // the only station is preselected
    await user.click(create);
    await waitFor(() => expect(api.find('POST', '/staff')[0]?.body).toEqual({ role: 'police_officer', email: 'sita@police.np', displayName: 'Sita Rai', police: { stationIds: ['st-1'], badgeNumber: 'NP-30001', rank: 'Constable' } }));
    expect(await screen.findByTestId('temp-password')).toHaveTextContent('Xk7mQ2pRvN9sTwBd');
  });

  it('shows officer availability and opens the assignment history', async () => {
    mockApi(me(), {
      'GET /police/officers': page([officer({ lastLocationAt: new Date(Date.now() - 120_000).toISOString() }), officer({ id: 'o2', displayName: 'Ram Thapa', dutyStatus: 'off_duty', available: false })]),
      'GET /police/officers/officer-1/assignments': page([{ id: 'a1', role: 'primary', status: 'declined', declinedReason: 'At another scene', assignedAt: '2026-12-29T04:00:00Z', case: { id: 'case-1', caseNumber: 'PC-2026-000042', category: 'theft', priority: 'high', status: 'triaged', isSos: false } }]),
    });
    renderApp('/officers');
    const user = userEvent.setup();
    const row = (await screen.findByRole('link', { name: 'Hari Karki' })).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent(/On duty.*Available.*2 min ago/);
    expect((screen.getByRole('link', { name: 'Ram Thapa' }).closest('tr') as HTMLElement)).toHaveTextContent('hidden (off duty)');
    await user.click(screen.getByRole('link', { name: 'Hari Karki' }));
    expect(await screen.findByText('At another scene')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PC-2026-000042' })).toHaveAttribute('href', '/cases/case-1');
  });
});
