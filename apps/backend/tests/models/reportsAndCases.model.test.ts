import { describe, expect, it } from 'vitest';
import { DisasterReportModel } from '../../src/modules/reports/disasterReport.model.js';
import { PoliceCaseModel } from '../../src/modules/police/policeCase.model.js';
import { AssignmentModel } from '../../src/modules/police/assignment.model.js';
import { normalizeError } from '../../src/middleware/errorHandler.js';
import { createCitizen, createStaff, createStation, newId } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

async function newReport(overrides: Record<string, unknown> = {}) {
  const citizen = await createCitizen();
  return DisasterReportModel.create({
    reporter: citizen._id,
    reporterPseudonym: citizen.pseudonym,
    category: 'landslide',
    description: 'Landslide blocking the road near the school',
    incidentLocation: { type: 'Point', coordinates: [83.98, 28.21] }, // Pokhara
    accuracyMeters: 12,
    locationSource: 'gps',
    ...overrides,
  });
}

async function newCase(overrides: Record<string, unknown> = {}) {
  const citizen = await createCitizen();
  const station = await createStation();
  return PoliceCaseModel.create({
    station: station._id,
    source: 'citizen_report',
    category: 'theft',
    reporter: citizen._id,
    reporterPseudonym: citizen.pseudonym,
    description: 'Motorbike stolen outside the market',
    incidentLocation: { type: 'Point', coordinates: [85.32, 27.7] },
    locationSource: 'gps',
    ...overrides,
  });
}

describe('DisasterReport', () => {
  it('stores the incident as a point and has no area field (GR-2)', async () => {
    const report = await newReport();
    expect(report.incidentLocation.type).toBe('Point');
    expect(
      Object.keys(DisasterReportModel.schema.paths).some((path) =>
        /area|polygon|radius|geometry/i.test(path),
      ),
    ).toBe(false);
  });

  it('rejects locations outside Nepal and swapped coordinates', async () => {
    await expect(
      newReport({ incidentLocation: { type: 'Point', coordinates: [28.21, 83.98] } }),
    ).rejects.toThrow(/coordinates/);
  });

  it('makes retries idempotent per reporter', async () => {
    const first = await newReport({ idempotencyKey: 'client-key-001' });
    const { _id, ...sameContent } = first.toObject();
    const retry = DisasterReportModel.create(sameContent);
    expect(normalizeError(await retry.catch((e: unknown) => e)).code).toBe('DUPLICATE_RESOURCE');
    // Another citizen may use the same key value.
    await expect(newReport({ idempotencyKey: 'client-key-001' })).resolves.toBeDefined();
  });

  it('enforces the verification workflow and its required fields', async () => {
    const verifier = await createStaff('government_verifier');
    const report = await newReport();

    report.status = 'verified';
    await expect(report.save()).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

    report.status = 'under_review';
    await report.save();
    report.status = 'rejected';
    report.reviewedBy = verifier._id;
    await expect(report.save()).rejects.toThrow(/rejectionReason/);
    report.rejectionReason = 'Photo shows a different location';
    await report.save();

    report.status = 'under_review';
    await expect(report.save()).rejects.toMatchObject({ code: 'INVALID_TRANSITION' }); // terminal
  });

  it('caps media and accepts only Cloudinary HTTPS URLs', async () => {
    await expect(
      newReport({
        media: [{ kind: 'image', publicId: 'x', secureUrl: 'https://evil.example/x.jpg' }],
      }),
    ).rejects.toThrow(/res\.cloudinary\.com/);
    const tooMany = Array.from({ length: 11 }, (_, i) => ({
      kind: 'image',
      publicId: `p${i}`,
      secureUrl: `https://res.cloudinary.com/demo/${i}.jpg`,
    }));
    await expect(newReport({ media: tooMany })).rejects.toThrow(/At most 10/);
  });
});

describe('PoliceCase', () => {
  it('assigns sequential, unique case numbers even under concurrency', async () => {
    const cases = await Promise.all(Array.from({ length: 8 }, () => newCase()));
    const numbers = cases.map((c) => c.caseNumber);
    expect(new Set(numbers).size).toBe(8);
    expect(numbers.every((n) => /^PC-\d{4}-\d{6}$/.test(n))).toBe(true);
  });

  it('forces critical priority for SOS and checks source rules', async () => {
    const sos = await newCase({ source: 'sos', isSos: true, priority: 'low' });
    expect(sos.priority).toBe('critical');
    await expect(newCase({ source: 'sos', isSos: false })).rejects.toThrow(/isSos/);
    await expect(
      newCase({ source: 'government_request', reporter: undefined, reporterPseudonym: undefined }),
    ).rejects.toThrow(/sourceAffectedArea/);
    await expect(newCase({ reporter: undefined })).rejects.toThrow(/reporter/);
  });

  it('walks the dispatch workflow and blocks illegal jumps', async () => {
    const dispatcher = await createStaff('dispatcher');
    const policeCase = await newCase();
    policeCase.status = 'closed';
    await expect(policeCase.save()).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

    for (const status of ['triaged', 'assigned', 'acknowledged', 'en_route', 'on_scene'] as const) {
      policeCase.status = status;
      await policeCase.save();
    }
    policeCase.status = 'resolved';
    await expect(policeCase.save()).rejects.toThrow(/outcomeCode/);
    policeCase.outcomeCode = 'resolved_on_scene';
    await policeCase.save();
    policeCase.status = 'closed';
    policeCase.closedBy = dispatcher._id;
    policeCase.closedAt = new Date();
    await policeCase.save();
    expect((await PoliceCaseModel.findById(policeCase._id))?.status).toBe('closed');
  });

  it('detects concurrent edits by two dispatchers (optimistic concurrency → 409)', async () => {
    const created = await newCase();
    const copyA = await PoliceCaseModel.findById(created._id);
    const copyB = await PoliceCaseModel.findById(created._id);
    copyA!.priority = 'high';
    await copyA!.save();
    copyB!.priority = 'low';
    const error = await copyB!.save().catch((e: unknown) => e);
    expect(normalizeError(error)).toMatchObject({ status: 409, code: 'CONFLICT_STATE' });
  });

  it('keeps caseNumber immutable', async () => {
    const policeCase = await newCase();
    const original = policeCase.caseNumber;
    policeCase.caseNumber = 'PC-HACKED';
    await policeCase.save();
    expect((await PoliceCaseModel.findById(policeCase._id))?.caseNumber).toBe(original);
  });
});

describe('Assignment', () => {
  async function setup() {
    const policeCase = await newCase();
    const dispatcher = await createStaff('dispatcher');
    const officerA = await createStaff('police_officer');
    const officerB = await createStaff('police_officer');
    const base = { case: policeCase._id, station: policeCase.station, assignedBy: dispatcher._id };
    return { base, officerA, officerB };
  }

  it('allows only one active primary officer per case', async () => {
    const { base, officerA, officerB } = await setup();
    await AssignmentModel.create({ ...base, officer: officerA._id, role: 'primary' });
    await expect(
      AssignmentModel.create({ ...base, officer: officerB._id, role: 'primary' }),
    ).rejects.toMatchObject({ code: 11000 });
    await expect(
      AssignmentModel.create({ ...base, officer: officerB._id, role: 'support' }),
    ).resolves.toBeDefined();
  });

  it('frees the primary slot after reassignment and keeps history', async () => {
    const { base, officerA, officerB } = await setup();
    const first = await AssignmentModel.create({ ...base, officer: officerA._id });
    first.status = 'reassigned';
    await first.save();
    expect(first.isActive).toBe(false);
    await AssignmentModel.create({ ...base, officer: officerB._id });
    expect(await AssignmentModel.countDocuments({ case: base.case })).toBe(2);
  });

  it('cannot assign the same officer twice while active; decline needs a reason', async () => {
    const { base, officerA } = await setup();
    const assignment = await AssignmentModel.create({
      ...base,
      officer: officerA._id,
      role: 'support',
    });
    await expect(
      AssignmentModel.create({ ...base, officer: officerA._id, role: 'primary' }),
    ).rejects.toMatchObject({ code: 11000 });
    assignment.status = 'declined';
    await expect(assignment.save()).rejects.toThrow(/reason/);
  });

  it('stamps acknowledgement time', async () => {
    const { base, officerA } = await setup();
    const assignment = await AssignmentModel.create({ ...base, officer: officerA._id });
    assignment.status = 'acknowledged';
    await assignment.save();
    expect(assignment.acknowledgedAt).toBeInstanceOf(Date);
  });

  it('rejects references that are not ObjectIds', async () => {
    await expect(
      AssignmentModel.create({
        case: 'abc',
        officer: newId(),
        station: newId(),
        assignedBy: newId(),
      }),
    ).rejects.toThrow(/case/);
  });
});
