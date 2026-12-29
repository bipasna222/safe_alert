import { trusted, type Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GovernmentAuthorityModel } from '../../src/modules/government/governmentAuthority.model.js';
import { PoliceOfficerModel } from '../../src/modules/police/policeOfficer.model.js';
import { PoliceStationModel } from '../../src/modules/police/policeStation.model.js';
import { createCitizen, createStaff, createStation, newId, square } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

describe('GovernmentAuthority', () => {
  const profile = (user: Types.ObjectId) => ({
    user,
    authorityName: 'District Administration Office, Kaski',
    level: 'district' as const,
    designation: 'Chief District Officer',
    districtCodes: ['KAS'],
  });

  it('attaches to a government user', async () => {
    const official = await createStaff('government_verifier');
    const created = await GovernmentAuthorityModel.create(profile(official._id));
    expect(created.level).toBe('district');
  });

  it('refuses citizens, police staff and missing users', async () => {
    const citizen = await createCitizen();
    const officer = await createStaff('police_officer');
    await expect(GovernmentAuthorityModel.create(profile(citizen._id))).rejects.toThrow(
      /government organisation/,
    );
    await expect(GovernmentAuthorityModel.create(profile(officer._id))).rejects.toThrow(
      /government organisation/,
    );
    await expect(GovernmentAuthorityModel.create(profile(newId()))).rejects.toThrow(
      /does not exist/,
    );
  });

  it('allows only one profile per user', async () => {
    const official = await createStaff('government_admin');
    await GovernmentAuthorityModel.create(profile(official._id));
    await expect(GovernmentAuthorityModel.create(profile(official._id))).rejects.toMatchObject({
      code: 11000,
    });
  });
});

describe('PoliceStation', () => {
  it('normalises the code and enforces uniqueness', async () => {
    await createStation({ code: 'ktm-01' });
    await expect(createStation({ code: 'KTM-01' })).rejects.toMatchObject({ code: 11000 });
  });

  it('validates the jurisdiction polygon', async () => {
    await expect(createStation({ jurisdiction: square(77.2, 28.6) })).rejects.toThrow(
      /outside Nepal/,
    );
    const station = await createStation({ jurisdiction: square() });
    expect(station.jurisdiction?.type).toBe('Polygon');
  });

  it('routes by jurisdiction ($geoIntersects) and by distance ($near)', async () => {
    const north = await createStation({
      name: 'North',
      jurisdiction: square(85.32, 27.74, 0.02),
      location: { type: 'Point', coordinates: [85.32, 27.74] },
    });
    await createStation({
      name: 'South',
      jurisdiction: square(85.32, 27.66, 0.02),
      location: { type: 'Point', coordinates: [85.32, 27.66] },
    });
    const incident = { type: 'Point' as const, coordinates: [85.321, 27.741] };

    const owning = await PoliceStationModel.findOne({
      jurisdiction: trusted({ $geoIntersects: { $geometry: incident } }),
    });
    expect(owning?.name).toBe('North');

    const nearest = await PoliceStationModel.findOne({
      location: trusted({ $near: { $geometry: incident } }),
    });
    expect(String(nearest?._id)).toBe(String(north._id));
  });
});

describe('PoliceOfficer', () => {
  it('requires a police user and at least one station', async () => {
    const station = await createStation();
    const verifier = await createStaff('government_verifier');
    await expect(
      PoliceOfficerModel.create({
        user: verifier._id,
        stationIds: [station._id],
        badgeNumber: 'B-1',
      }),
    ).rejects.toThrow(/police role/);

    const officer = await createStaff('police_officer');
    await expect(
      PoliceOfficerModel.create({ user: officer._id, stationIds: [], badgeNumber: 'B-2' }),
    ).rejects.toThrow(/at least one station/);
  });

  it('keeps a location only while on duty', async () => {
    const station = await createStation();
    const user = await createStaff('police_officer');
    const officer = await PoliceOfficerModel.create({
      user: user._id,
      stationIds: [station._id],
      badgeNumber: 'np-123',
      dutyStatus: 'on_duty',
      lastLocation: { type: 'Point', coordinates: [85.32, 27.7] },
    });
    expect(officer.badgeNumber).toBe('NP-123');
    expect(officer.lastLocationAt).toBeInstanceOf(Date);

    officer.dutyStatus = 'off_duty';
    await officer.save();
    const reloaded = await PoliceOfficerModel.findById(officer._id).lean();
    expect(reloaded?.lastLocation).toBeUndefined();
    expect(reloaded?.lastLocationAt).toBeUndefined();
  });

  it('enforces unique badge numbers', async () => {
    const station = await createStation();
    const a = await createStaff('police_officer');
    const b = await createStaff('dispatcher');
    await PoliceOfficerModel.create({
      user: a._id,
      stationIds: [station._id],
      badgeNumber: 'B-77',
    });
    await expect(
      PoliceOfficerModel.create({ user: b._id, stationIds: [station._id], badgeNumber: 'b-77' }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});
