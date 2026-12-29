import { trusted } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AffectedAreaModel } from '../../src/modules/zones/affectedArea.model.js';
import { createApprovedArea, createStaff, square } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';
import type { Position } from '../../src/utils/geo.js';

useTestDatabase();

async function newDraft(overrides: Record<string, unknown> = {}) {
  const drafter = await createStaff('government_verifier');
  const area = await AffectedAreaModel.create({
    title: 'Koshi flood zone',
    hazardType: 'flood',
    severity: 'severe',
    geometry: square(),
    draftedBy: drafter._id,
    ...overrides,
  });
  return { area, drafter };
}

describe('AffectedArea', () => {
  it('computes the area server-side and normalises winding', async () => {
    const clockwise = {
      type: 'Polygon',
      coordinates: [[...(square().coordinates[0] as Position[])].reverse()],
    };
    const { area } = await newDraft({ geometry: clockwise, areaKm2: 999_999 });
    expect(area.areaKm2).toBeGreaterThan(17);
    expect(area.areaKm2).toBeLessThan(18);
    expect(area.geometry.coordinates).toEqual(square().coordinates);
    expect(String(area.lineage)).toBe(String(area._id));
  });

  it('rejects invalid polygons with a helpful message', async () => {
    const bowTie = {
      type: 'Polygon',
      coordinates: [
        [
          [85.3, 27.7],
          [85.34, 27.74],
          [85.34, 27.7],
          [85.3, 27.74],
          [85.3, 27.7],
        ],
      ],
    };
    await expect(newDraft({ geometry: bowTie })).rejects.toThrow(/self-intersection/);
    await expect(
      newDraft({ geometry: { type: 'Point', coordinates: [85.3, 27.7] } }),
    ).rejects.toThrow(/geometry/);
  });

  it('must be created as a draft (no shortcut to approved)', async () => {
    const approver = await createStaff('government_admin');
    await expect(
      newDraft({ status: 'approved', approvedBy: approver._id, approvedAt: new Date() }),
    ).rejects.toThrow(/created as a draft/);
  });

  it('cannot skip pending_approval', async () => {
    const { area } = await newDraft();
    area.status = 'approved';
    await expect(area.save()).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('requires a validity window from submission on', async () => {
    const { area } = await newDraft();
    area.status = 'pending_approval';
    await expect(area.save()).rejects.toThrow(/validFrom and validUntil/);
    area.validFrom = new Date();
    area.validUntil = new Date(Date.now() - 1000);
    await expect(area.save()).rejects.toThrow(/after validFrom/);
  });

  it('enforces four-eyes approval (drafter cannot approve)', async () => {
    const { area, drafter } = await newDraft();
    area.status = 'pending_approval';
    area.validFrom = new Date();
    area.validUntil = new Date(Date.now() + 3600_000);
    await area.save();
    area.status = 'approved';
    area.approvedBy = drafter._id;
    area.approvedAt = new Date();
    await expect(area.save()).rejects.toThrow(/separation of duties/);
  });

  it('requires a comment when an approver returns the area to draft', async () => {
    const { area } = await newDraft();
    Object.assign(area, {
      status: 'pending_approval',
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 3600_000),
    });
    await area.save();
    const reloaded = (await AffectedAreaModel.findById(area._id))!;
    reloaded.status = 'draft';
    await expect(reloaded.save()).rejects.toThrow(/comment is required/);
    reloaded.returnComment = 'Boundary cuts through the river; extend 500 m east';
    await expect(reloaded.save()).resolves.toBeDefined();
  });

  it('freezes geometry and published parameters once approved', async () => {
    const { area } = await createApprovedArea();
    const loaded = (await AffectedAreaModel.findById(area._id))!;
    loaded.geometry = square(85.33, 27.71);
    await expect(loaded.save()).rejects.toThrow(/only be edited while the area is a draft/);

    const again = (await AffectedAreaModel.findById(area._id))!;
    again.validUntil = new Date(Date.now() + 7 * 24 * 3600_000);
    await expect(again.save()).rejects.toThrow(/cannot be changed on an approved area/);
  });

  it('allows only one approved version per lineage', async () => {
    const { area, approver } = await createApprovedArea();
    const drafter = await createStaff('government_verifier');
    const v2 = await AffectedAreaModel.create({
      title: 'Flood zone (extended)',
      hazardType: 'flood',
      severity: 'severe',
      geometry: square(85.32, 27.7, 0.03),
      draftedBy: drafter._id,
      lineage: area.lineage,
      version: 2,
      supersedes: area._id,
    });
    Object.assign(v2, {
      status: 'pending_approval',
      validFrom: new Date(),
      validUntil: new Date(Date.now() + 3600_000),
    });
    await v2.save();
    Object.assign(v2, { status: 'approved', approvedBy: approver._id, approvedAt: new Date() });
    await expect(v2.save()).rejects.toMatchObject({ code: 11000 });

    // Correct order: supersede v1 first, then approve v2.
    const v1 = (await AffectedAreaModel.findById(area._id))!;
    v1.status = 'superseded';
    await v1.save();
    const v2Reloaded = (await AffectedAreaModel.findById(v2._id))!;
    Object.assign(v2Reloaded, {
      status: 'approved',
      approvedBy: approver._id,
      approvedAt: new Date(),
    });
    await expect(v2Reloaded.save()).resolves.toBeDefined();
  });

  it('answers "which approved zones contain this point?" through the 2dsphere index', async () => {
    await createApprovedArea({ geometry: square(85.32, 27.7, 0.02) });
    await createApprovedArea({ geometry: square(84.0, 28.2, 0.02) });
    const inside = await AffectedAreaModel.find({
      status: 'approved',
      geometry: trusted({
        $geoIntersects: { $geometry: { type: 'Point', coordinates: [85.325, 27.705] } },
      }),
    });
    expect(inside).toHaveLength(1);

    const plan = await AffectedAreaModel.find({
      geometry: trusted({
        $geoIntersects: { $geometry: { type: 'Point', coordinates: [85.325, 27.705] } },
      }),
    }).explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('geometry_2dsphere');
  });

  it('requires a reason to lift', async () => {
    const { area, approver } = await createApprovedArea();
    const loaded = (await AffectedAreaModel.findById(area._id))!;
    loaded.status = 'lifted';
    loaded.liftedBy = approver._id;
    await expect(loaded.save()).rejects.toThrow(/liftReason/);
    loaded.liftReason = 'Water levels receded';
    loaded.liftedAt = new Date();
    await expect(loaded.save()).resolves.toBeDefined();
  });
});
