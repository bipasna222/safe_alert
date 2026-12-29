import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { fail, ok } from '@/test/fakeFetch';
import { disasterReport, notification, pageMeta, policeReport, zone } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

function answerNextAlert(buttonText: string) {
  jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => {
    buttons?.find((button) => button.text === buttonText)?.onPress?.();
  });
}

describe('tracking workflows', () => {
  it('report history: empty state with a call to action', async () => {
    await renderApp({ signedIn: true });
    await fireEvent.press(await screen.findByTestId('tab-reports'));
    expect(await screen.findByTestId('reports-empty')).toBeOnTheScreen();
  });

  it('report history: error state, then retry', async () => {
    let serverDown = true;
    await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/reports/disaster/mine', () => (serverDown ? fail(403, 'FORBIDDEN') : ok([disasterReport()], pageMeta(1))));
        f.set('GET', '/reports/police/mine', () => (serverDown ? fail(403, 'FORBIDDEN') : ok([], pageMeta(0))));
      },
    });
    await fireEvent.press(await screen.findByTestId('tab-reports'));
    expect(await screen.findByTestId('reports-error')).toBeOnTheScreen();
    serverDown = false;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('reports-list')).toBeOnTheScreen();
  });

  it('history merges both kinds newest first; a report opens with its status and updates; it can be cancelled', async () => {
    const flood = disasterReport({
      id: '64b7f0c2a1b2c3d4e5f6a001',
      createdAt: '2026-12-20T10:00:00.000Z',
      timeline: [{ id: 't1', status: 'received', message: 'Report received', createdAt: '2026-12-20T10:00:00.000Z' }],
    });
    const theft = policeReport({ id: '64b7f0c2a1b2c3d4e5f6a002', createdAt: '2026-12-22T10:00:00.000Z', caseNumber: 'PC-2026-000777' });
    const { fake } = await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/reports/disaster/mine', ok([flood], pageMeta(1)));
        f.set('GET', '/reports/police/mine', ok([theft], pageMeta(1)));
        f.set('GET', `/reports/disaster/${flood.id}`, ok(flood), ok({ ...flood, status: 'cancelled', canCancel: false }));
        f.set('POST', `/reports/disaster/${flood.id}/cancel`, ok({ ...flood, status: 'cancelled', canCancel: false }));
      },
    });

    await fireEvent.press(await screen.findByTestId('tab-reports'));
    await screen.findByTestId('reports-list');
    const items = screen.getAllByTestId(/^report-item-/);
    expect(items.map((item) => item.props.testID)).toEqual([`report-item-${theft.id}`, `report-item-${flood.id}`]);
    expect(screen.getByText('Case PC-2026-000777')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId(`report-item-${flood.id}`));
    expect(await screen.findByTestId('report-detail-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('status-tracker')).toBeOnTheScreen();
    expect(screen.getByText('Report received')).toBeOnTheScreen();

    answerNextAlert('Yes, cancel report');
    await fireEvent.press(screen.getByTestId('report-cancel'));
    await waitFor(() => expect(fake.callsTo('POST', `/reports/disaster/${flood.id}/cancel`)).toHaveLength(1));
    expect(await screen.findByText('You cancelled this report.')).toBeOnTheScreen();
    expect(screen.queryByTestId('report-cancel')).toBeNull();
  });

  it('answering an official request for more information', async () => {
    const report = disasterReport({ id: '64b7f0c2a1b2c3d4e5f6a003', status: 'more_information_needed', canRespond: true, canCancel: false });
    const { fake } = await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/reports/disaster/mine', ok([report], pageMeta(1)));
        f.set('GET', `/reports/disaster/${report.id}`, ok(report), ok({ ...report, status: 'under_review', canRespond: false }));
        f.set('POST', `/reports/disaster/${report.id}/respond`, ok({ ...report, status: 'under_review', canRespond: false }));
      },
    });
    await fireEvent.press(await screen.findByTestId('tab-reports'));
    await fireEvent.press(await screen.findByTestId(`report-item-${report.id}`));
    expect(await screen.findByTestId('respond-card')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('respond-message'), 'Water reached the second floor.');
    await fireEvent.press(screen.getByTestId('respond-submit'));
    await waitFor(() => expect(fake.callsTo('POST', `/reports/disaster/${report.id}/respond`)[0]?.body).toEqual({ message: 'Water reached the second floor.' }));
    await waitFor(() => expect(screen.queryByTestId('respond-card')).toBeNull());
  });

  it('a report that no longer exists shows a clear message', async () => {
    const report = disasterReport({ id: '64b7f0c2a1b2c3d4e5f6a004' });
    await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/reports/disaster/mine', ok([report], pageMeta(1)));
        f.set('GET', `/reports/disaster/${report.id}`, fail(404, 'REPORT_NOT_FOUND'));
      },
    });
    await fireEvent.press(await screen.findByTestId('tab-reports'));
    await fireEvent.press(await screen.findByTestId(`report-item-${report.id}`));
    expect(await screen.findByTestId('report-not-found')).toBeOnTheScreen();
  });

  it('notifications: unread badge; tapping an update marks it read and opens the report', async () => {
    const report = disasterReport({ id: '64b7f0c2a1b2c3d4e5f6a005', status: 'verified' });
    const update = notification({ id: 'n-1', title: 'Report verified', related: { model: 'DisasterReport', id: report.id } });
    const { fake } = await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/notifications/unread-count', ok({ unread: 1 }));
        f.set('GET', '/notifications', ok([update], pageMeta(1)));
        f.set('POST', '/notifications/n-1/read', ok({ ...update, readAt: '2026-12-29T00:00:00.000Z' }));
        f.set('GET', `/reports/disaster/${report.id}`, ok(report));
      },
    });
    await fireEvent.press(await screen.findByTestId('tab-alerts'));
    await fireEvent.press(await screen.findByTestId('notification-n-1'));
    expect(await screen.findByTestId('report-detail-screen')).toBeOnTheScreen();
    await waitFor(() => expect(fake.callsTo('POST', '/notifications/n-1/read')).toHaveLength(1));
  });

  it('a critical alert opens the full-screen emergency warning with the zone details', async () => {
    const area = zone({ id: '64b7f0c2a1b2c3d4e5f6b001', title: 'Koshi flood zone', severity: 'severe' });
    const alert = notification({ id: 'n-2', type: 'alert_critical', priority: 'critical', audience: 'inside_zone', title: 'Evacuate now', related: { model: 'AffectedArea', id: area.id } });
    await renderApp({
      signedIn: true,
      routes: (f) => {
        f.set('GET', '/notifications', ok([alert], pageMeta(1)));
        f.set('POST', '/notifications/n-2/read', ok(alert));
        f.set('GET', `/zones/active/${area.id}`, ok(area));
      },
    });
    await fireEvent.press(await screen.findByTestId('tab-alerts'));
    await fireEvent.press(await screen.findByTestId('notification-n-2'));
    expect(await screen.findByTestId('emergency-warning-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('warning-heading')).toHaveTextContent('Evacuate now');
    expect(screen.getByText('You may be inside the affected area.')).toBeOnTheScreen();
    expect(await screen.findByText('Severity: Severe')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('warning-ack'));
    expect(await screen.findByTestId('notifications-screen')).toBeOnTheScreen();
  });

  it('home warns when the person is inside an approved danger zone (asked anonymously)', async () => {
    const area = zone({ title: 'Melamchi riverbank' });
    const { fake } = await renderApp({ signedIn: true, routes: (f) => f.set('GET', '/zones/active', ok([area], pageMeta(1))) });
    expect(await screen.findByTestId('zone-inside')).toBeOnTheScreen();
    const zoneCall = fake.callsTo('GET', '/zones/active')[0]!;
    expect(zoneCall.headers.Authorization).toBeUndefined();
    expect(zoneCall.path).toContain('lat=27.7172');
  });

  it('safety screen: emergency numbers and guidance are available offline-first', async () => {
    await renderApp({ signedIn: true });
    await fireEvent.press(await screen.findByTestId('tab-safety'));
    expect(await screen.findByTestId('safety-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('dial-police')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('safety-topic-earthquake').children[0] as never);
    expect(await screen.findByText(/Drop to the ground/)).toBeOnTheScreen();
  });
});
