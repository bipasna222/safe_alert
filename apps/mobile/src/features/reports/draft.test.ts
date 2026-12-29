import type { DeviceFix } from '../location/locationService';
import { buildSubmission, createDraft, draftReducer, toIncidentLocationInput, type DraftAction, type ReportDraft } from './draft';

const fix: DeviceFix = { latitude: 27.7172, longitude: 85.324, accuracyMeters: 8.26, source: 'gps', capturedAt: 0 };
const apply = (draft: ReportDraft, ...actions: DraftAction[]) => actions.reduce(draftReducer, draft);

describe('report draft: reporter position vs incident location', () => {
  it('does not use the reporter position as the incident location unless asked', () => {
    const draft = apply(createDraft('disaster', 'k'), { type: 'setReporterFix', fix });
    expect(draft.reporterFix).toEqual(fix);
    expect(draft.incident).toBeNull();
    expect(buildSubmission({ ...draft, categoryId: 'flood', description: 'Water rising' })).toEqual({ ok: false, missing: 'location' });
  });

  it('"it happened here" copies the GPS fix with its accuracy', () => {
    const draft = apply(createDraft('disaster', 'k'), { type: 'setReporterFix', fix }, { type: 'useReporterFixAsIncident' });
    expect(draft.incident).toEqual({ latitude: fix.latitude, longitude: fix.longitude, source: 'gps', accuracyMeters: 8.26 });
  });

  it('moving the pin on the map makes the location manual and drops the GPS accuracy', () => {
    const draft = apply(
      createDraft('police', 'k'),
      { type: 'setReporterFix', fix },
      { type: 'useReporterFixAsIncident' },
      { type: 'setIncidentFromMap', point: { latitude: 27.72, longitude: 85.33 } },
    );
    expect(draft.incident).toEqual({ latitude: 27.72, longitude: 85.33, source: 'manual', accuracyMeters: null });
    expect(draft.reporterFix).toEqual(fix); // the person's position is unchanged
  });

  it('confirming the map without really moving keeps the original GPS fix', () => {
    const draft = apply(
      createDraft('police', 'k'),
      { type: 'setReporterFix', fix },
      { type: 'useReporterFixAsIncident' },
      { type: 'setIncidentFromMap', point: { latitude: fix.latitude + 0.00001, longitude: fix.longitude } }, // ~1 m
    );
    expect(draft.incident?.source).toBe('gps');
  });

  it('sends only the incident point, rounded, with accuracy only for device fixes', () => {
    expect(toIncidentLocationInput({ latitude: 27.71721234, longitude: 85.32409876, source: 'gps', accuracyMeters: 8.26 }, '  near the bridge  ')).toEqual({
      latitude: 27.717212,
      longitude: 85.324099,
      source: 'gps',
      accuracyMeters: 8.3,
      address: 'near the bridge',
    });
    expect(toIncidentLocationInput({ latitude: 27.7, longitude: 85.3, source: 'manual', accuracyMeters: 50 }, '')).toEqual({ latitude: 27.7, longitude: 85.3, source: 'manual' });
  });
});

describe('buildSubmission', () => {
  const ready = (kind: 'disaster' | 'police', categoryId: string) =>
    apply(createDraft(kind, 'key-1'), { type: 'setCategory', categoryId }, { type: 'setReporterFix', fix }, { type: 'useReporterFixAsIncident' }, { type: 'setDescription', description: '  Something happened  ' });

  it('builds the disaster body with severity, and never includes the reporter fix', () => {
    const result = buildSubmission(apply(ready('disaster', 'flood'), { type: 'setSeverity', severity: 'high' }));
    expect(result).toEqual({
      ok: true,
      submission: {
        kind: 'disaster',
        body: { category: 'flood', description: 'Something happened', selfSeverity: 'high', media: [], location: { latitude: 27.7172, longitude: 85.324, source: 'gps', accuracyMeters: 8.3 } },
      },
    });
    expect(JSON.stringify(result)).not.toContain('reporter');
  });

  it('maps the police "robbery" choice to the backend category, without severity', () => {
    const result = buildSubmission(ready('police', 'robbery'));
    expect(result.ok && result.submission.body.category).toBe('assault');
    expect(result.ok && 'selfSeverity' in result.submission.body).toBe(false);
  });

  it('maps the other catch-all choices', () => {
    expect(buildSubmission(ready('disaster', 'otherNatural'))).toMatchObject({ submission: { body: { category: 'other' } } });
    expect(buildSubmission(ready('police', 'roadAccident'))).toMatchObject({ submission: { body: { category: 'traffic_accident' } } });
  });

  it('waits for uploads and only sends uploaded media', () => {
    const local = { uri: 'file:///a.jpg', kind: 'image' as const };
    const remote = { kind: 'image' as const, publicId: 'p', secureUrl: 'https://res.cloudinary.com/d/image/upload/p' };
    let draft = apply(ready('disaster', 'fire'), { type: 'addEvidence', item: { localId: 'e1', local, status: 'uploading', progress: 0.5 } });
    expect(buildSubmission(draft)).toEqual({ ok: false, missing: 'uploads' });
    draft = apply(draft, { type: 'updateEvidence', localId: 'e1', patch: { status: 'uploaded', progress: 1, remote } });
    expect(buildSubmission(draft)).toMatchObject({ ok: true, submission: { body: { media: [remote] } } });
  });

  it('explains what is missing, in order', () => {
    expect(buildSubmission(createDraft('disaster', 'k'))).toEqual({ ok: false, missing: 'category' });
    expect(buildSubmission(apply(ready('disaster', 'flood'), { type: 'setDescription', description: '   ' }))).toEqual({ ok: false, missing: 'description' });
  });
});
