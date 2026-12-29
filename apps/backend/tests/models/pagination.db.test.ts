import { describe, expect, it } from 'vitest';
import { PoliceCaseModel } from '../../src/modules/police/policeCase.model.js';
import { paginate, type PageParams } from '../../src/utils/pagination.js';
import { createCitizen, createStation } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

/** Inserts cases where several share the exact same sort value, to prove ties are handled. */
async function seedCases(count: number) {
  const station = await createStation();
  const citizen = await createCitizen();
  const sameInstant = new Date('2026-12-01T00:00:00Z');
  const docs = Array.from({ length: count }, (_, i) => ({
    caseNumber: `PC-2026-${String(i + 1).padStart(6, '0')}`,
    station: station._id,
    source: 'citizen_report',
    category: 'theft',
    priority: i % 2 === 0 ? 'high' : 'low',
    reporter: citizen._id,
    reporterPseudonym: citizen.pseudonym,
    description: `Case ${i}`,
    incidentLocation: { type: 'Point', coordinates: [85.32, 27.7] },
    locationSource: 'gps',
    // Groups of three share a timestamp.
    createdAt: new Date(sameInstant.getTime() + Math.floor(i / 3) * 1000),
  }));
  await PoliceCaseModel.collection.insertMany(
    docs.map((doc) => ({
      ...doc,
      updatedAt: doc.createdAt,
      status: 'new',
      isSos: false,
      media: [],
      __v: 0,
    })),
  );
  return station;
}

async function walk(params: Omit<PageParams, 'cursor'>, filter = {}) {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 50; guard++) {
    const page = await paginate(PoliceCaseModel, filter, { ...params, cursor });
    seen.push(...page.items.map((item) => item.caseNumber));
    if (!page.meta.nextCursor) break;
    cursor = page.meta.nextCursor;
  }
  return seen;
}

describe('paginate (keyset)', () => {
  it('visits every document exactly once across pages, even with tied sort values', async () => {
    await seedCases(17);
    for (const order of ['asc', 'desc'] as const) {
      const seen = await walk({ limit: 4, sortBy: 'createdAt', order, withTotal: false });
      expect(seen).toHaveLength(17);
      expect(new Set(seen).size).toBe(17);
    }
  });

  it('returns rows in the requested order', async () => {
    await seedCases(9);
    const seen = await walk({ limit: 2, sortBy: 'createdAt', order: 'desc', withTotal: false });
    const all = await PoliceCaseModel.find().sort({ createdAt: -1, _id: -1 }).lean();
    expect(seen).toEqual(all.map((doc) => doc.caseNumber));
  });

  it('combines with filters and string sort fields', async () => {
    await seedCases(10);
    const seen = await walk(
      { limit: 3, sortBy: 'caseNumber', order: 'asc', withTotal: false },
      { priority: 'high' },
    );
    expect(seen).toEqual([
      'PC-2026-000001',
      'PC-2026-000003',
      'PC-2026-000005',
      'PC-2026-000007',
      'PC-2026-000009',
    ]);
  });

  it('reports the total only on request', async () => {
    await seedCases(5);
    const withTotal = await paginate(
      PoliceCaseModel,
      {},
      { limit: 2, sortBy: '_id', order: 'asc', withTotal: true },
    );
    expect(withTotal.meta.total).toBe(5);
    const without = await paginate(
      PoliceCaseModel,
      {},
      { limit: 2, sortBy: '_id', order: 'asc', withTotal: false },
    );
    expect(without.meta).not.toHaveProperty('total');
  });
});
