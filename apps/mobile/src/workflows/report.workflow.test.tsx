import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { fail } from '@/test/fakeFetch';
import { disasterReport, policeReport } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as Location.LocationPermissionResponse;
const blocked = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' } as Location.LocationPermissionResponse;

afterEach(() => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
});

async function startReport(kind: 'disaster' | 'police', categoryId: string) {
  await screen.findByTestId('home-screen');
  await fireEvent.press(screen.getByTestId(`home-report-${kind}`));
  await fireEvent.press(await screen.findByTestId(`category-${categoryId}`));
  await fireEvent.press(screen.getByTestId('category-next'));
  await screen.findByTestId('report-location-step');
}

async function describeAndReview(text: string) {
  await fireEvent.press(screen.getByTestId('location-next'));
  await fireEvent.changeText(await screen.findByTestId('report-description'), text);
}

describe('reporting workflows', () => {
  it('disaster report at my GPS position: submitted once with an idempotency key, then a report ID', async () => {
    const created = disasterReport({ id: '64b7f0c2a1b2c3d4e5f60001' });
    const { fake } = await renderApp({ signedIn: true, routes: (f) => f.set('POST', '/reports/disaster', { status: 201, body: { success: true, data: created } }) });

    await startReport('disaster', 'flood');
    // The person's position is found, but NOT used as the incident location until they say so.
    expect(await screen.findByTestId('reporter-fix')).toBeOnTheScreen();
    expect(screen.getByTestId('incident-not-set')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('location-next'));
    expect(await screen.findByTestId('location-required')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('use-my-location'));
    await describeAndReview('Bagmati is over the road near the bridge');
    await fireEvent.press(screen.getByTestId('severity-high'));
    await fireEvent.press(screen.getByTestId('details-next'));
    await fireEvent.press(await screen.findByTestId('review-submit'));

    expect(await screen.findByTestId('report-success-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('success-primary-id')).toHaveTextContent(created.id);

    const [call] = fake.callsTo('POST', '/reports/disaster');
    expect(call!.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(call!.body).toEqual({
      category: 'flood',
      description: 'Bagmati is over the road near the bridge',
      selfSeverity: 'high',
      media: [],
      location: { latitude: 27.7172, longitude: 85.324, source: 'gps', accuracyMeters: 12 },
    });
  });

  it('police report with the pin moved on the map: sent as a manual location, shows the case number', async () => {
    const created = policeReport({ caseNumber: 'PC-2026-004242' });
    const { fake } = await renderApp({ signedIn: true, routes: (f) => f.set('POST', '/reports/police', { status: 201, body: { success: true, data: created } }) });

    await startReport('police', 'roadAccident');
    await screen.findByTestId('reporter-fix');
    await fireEvent.press(screen.getByTestId('choose-on-map'));
    const map = await screen.findByTestId('incident-map');
    await fireEvent(map, 'regionChangeComplete', { latitude: 27.7, longitude: 85.31, latitudeDelta: 0.005, longitudeDelta: 0.005 });
    await fireEvent.press(screen.getByTestId('picker-confirm'));

    expect(await screen.findByTestId('incident-distance')).toBeOnTheScreen();
    expect(screen.getByTestId('incident-source')).toHaveTextContent('Pin placed by you');
    await describeAndReview('Motorbike hit a pedestrian');
    expect(screen.queryByTestId('severity-high')).toBeNull(); // police reports have no self-severity
    await fireEvent.press(screen.getByTestId('details-next'));
    await fireEvent.press(await screen.findByTestId('review-submit'));

    expect(await screen.findByTestId('success-primary-id')).toHaveTextContent('PC-2026-004242');
    expect(fake.callsTo('POST', '/reports/police')[0]!.body).toEqual({
      category: 'traffic_accident',
      description: 'Motorbike hit a pedestrian',
      media: [],
      location: { latitude: 27.7, longitude: 85.31, source: 'manual' },
    });
  });

  it('location permission blocked: explains it and still lets the person place the pin', async () => {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue(blocked);
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(blocked);
    const { fake } = await renderApp({ signedIn: true, routes: (f) => f.set('POST', '/reports/disaster', { status: 201, body: { success: true, data: disasterReport() } }) });

    await startReport('disaster', 'landslide');
    expect(await screen.findByTestId('location-blocked')).toBeOnTheScreen();
    expect(screen.queryByTestId('use-my-location')).toBeNull();
    await fireEvent.press(screen.getByTestId('choose-on-map'));
    await fireEvent(await screen.findByTestId('incident-map'), 'regionChangeComplete', { latitude: 28.2, longitude: 83.98, latitudeDelta: 0.01, longitudeDelta: 0.01 });
    await fireEvent.press(screen.getByTestId('picker-confirm'));
    await describeAndReview('Road blocked by debris');
    await fireEvent.press(screen.getByTestId('details-next'));
    await fireEvent.press(await screen.findByTestId('review-submit'));
    await screen.findByTestId('report-success-screen');
    expect(fake.callsTo('POST', '/reports/disaster')[0]!.body).toMatchObject({ location: { latitude: 28.2, longitude: 83.98, source: 'manual' } });
  });

  it('network failure while sending: says it was not sent; retrying reuses the same key (no duplicate)', async () => {
    const created = disasterReport();
    const { fake } = await renderApp({
      signedIn: true,
      routes: (f) =>
        f.set(
          'POST',
          '/reports/disaster',
          new TypeError('Network request failed'),
          new TypeError('Network request failed'),
          new TypeError('Network request failed'),
          { status: 201, body: { success: true, data: created } },
        ),
    });

    await startReport('disaster', 'fire');
    await screen.findByTestId('reporter-fix');
    await fireEvent.press(screen.getByTestId('use-my-location'));
    await describeAndReview('Fire in the market building');
    await fireEvent.press(screen.getByTestId('details-next'));
    await fireEvent.press(await screen.findByTestId('review-submit'));

    expect(await screen.findByTestId('review-error', {}, { timeout: 8000 })).toBeOnTheScreen();
    expect(screen.getByText(/It is safe to try again/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('review-submit'));
    await screen.findByTestId('report-success-screen', {}, { timeout: 5000 });

    const keys = fake.callsTo('POST', '/reports/disaster').map((c) => c.headers['Idempotency-Key']);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(1);
  }, 20_000);

  it('no police station for the location: tells the person to call the emergency number', async () => {
    await renderApp({ signedIn: true, routes: (f) => f.set('POST', '/reports/police', fail(503, 'NO_STATION_AVAILABLE')) });
    await startReport('police', 'theft');
    await screen.findByTestId('reporter-fix');
    await fireEvent.press(screen.getByTestId('use-my-location'));
    await describeAndReview('Phone snatched');
    await fireEvent.press(screen.getByTestId('details-next'));
    await fireEvent.press(await screen.findByTestId('review-submit'));
    await waitFor(() => expect(screen.getByText('No police station could be found for this location. Please call 100.')).toBeOnTheScreen());
  });
});
