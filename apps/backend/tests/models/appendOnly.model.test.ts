import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/auditLog.model.js';
import { recordAudit } from '../../src/modules/audit/audit.service.js';
import { CaseUpdateModel } from '../../src/modules/police/caseUpdate.model.js';
import { createStaff, newId } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

describe('AuditLog', () => {
  it('records an entry through the audit service', async () => {
    const admin = await createStaff('government_admin');
    const target = newId();
    const entry = await recordAudit({
      action: 'zone.approve',
      actor: { id: admin._id, role: 'government_admin' },
      target: { type: 'AffectedArea', id: target },
      summary: 'Approved affected area',
      request: { ip: '10.0.0.1', requestId: 'req-12345678' },
    });
    expect(entry.outcome).toBe('success');
    expect(entry.createdAt).toBeInstanceOf(Date);
    expect(entry.toObject()).not.toHaveProperty('updatedAt');
  });

  it('validates the action format and actor/target pairing', async () => {
    await expect(recordAudit({ action: 'Approve Zone' })).rejects.toThrow(/domain.verb/);
    await expect(AuditLogModel.create({ action: 'zone.approve', actor: newId() })).rejects.toThrow(
      /actorRole/,
    );
  });

  it('refuses updates and deletes through Mongoose', async () => {
    const entry = await recordAudit({ action: 'staff.create' });
    await expect(
      AuditLogModel.updateOne({ _id: entry._id }, { summary: 'tampered' }),
    ).rejects.toThrow(/append-only/);
    await expect(
      AuditLogModel.findOneAndUpdate({ _id: entry._id }, { summary: 'x' }),
    ).rejects.toThrow(/append-only/);
    await expect(AuditLogModel.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(entry.deleteOne()).rejects.toThrow(/append-only/);
    entry.summary = 'tampered';
    await expect(entry.save()).rejects.toThrow(/append-only/);
    expect(await AuditLogModel.countDocuments()).toBe(1);
  });
});

describe('CaseUpdate (timeline)', () => {
  it('stores status changes, notes and SOS location trail points', async () => {
    const officer = await createStaff('police_officer');
    const caseId = newId();
    await CaseUpdateModel.create({
      subjectType: 'PoliceCase',
      subjectId: caseId,
      type: 'status_change',
      fromStatus: 'assigned',
      toStatus: 'acknowledged',
      author: officer._id,
      authorRole: 'police_officer',
      visibility: 'reporter',
    });
    await CaseUpdateModel.create({
      subjectType: 'PoliceCase',
      subjectId: caseId,
      type: 'location_update',
      location: { type: 'Point', coordinates: [85.32, 27.7] },
      accuracyMeters: 8,
    });
    const timeline = await CaseUpdateModel.find({
      subjectType: 'PoliceCase',
      subjectId: caseId,
    }).sort({ createdAt: 1 });
    expect(timeline.map((entry) => entry.type)).toEqual(['status_change', 'location_update']);
  });

  it('validates entry-type requirements', async () => {
    const base = { subjectType: 'DisasterReport' as const, subjectId: newId() };
    await expect(CaseUpdateModel.create({ ...base, type: 'status_change' })).rejects.toThrow(
      /fromStatus/,
    );
    await expect(CaseUpdateModel.create({ ...base, type: 'note' })).rejects.toThrow(/need text/);
    await expect(CaseUpdateModel.create({ ...base, type: 'location_update' })).rejects.toThrow(
      /need a location/,
    );
    await expect(
      CaseUpdateModel.create({ ...base, type: 'note', note: 'x', subjectType: 'User' as never }),
    ).rejects.toThrow(/subjectType/);
  });

  it('is append-only', async () => {
    const entry = await CaseUpdateModel.create({
      subjectType: 'PoliceCase',
      subjectId: newId(),
      type: 'note',
      note: 'Arrived on scene',
    });
    await expect(CaseUpdateModel.updateMany({}, { note: 'edited' })).rejects.toThrow(/append-only/);
    await expect(CaseUpdateModel.deleteOne({ _id: entry._id })).rejects.toThrow(/append-only/);
  });
});

describe('Indexes', () => {
  it('creates a 2dsphere index on every geospatial field', async () => {
    const expected: Record<string, string[]> = {
      DisasterReport: ['incidentLocation'],
      PoliceCase: ['incidentLocation'],
      PoliceStation: ['location', 'jurisdiction'],
      PoliceOfficer: ['lastLocation'],
      AffectedArea: ['geometry'],
      CaseUpdate: ['location'],
    };
    for (const [modelName, fields] of Object.entries(expected)) {
      const indexes = await mongoose.model(modelName).collection.indexes();
      for (const field of fields) {
        expect(
          indexes.some((index) => index.key[field] === '2dsphere'),
          `${modelName}.${field}`,
        ).toBe(true);
      }
    }
  });
});
