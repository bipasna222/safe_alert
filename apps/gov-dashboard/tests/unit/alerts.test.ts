import { describe, expect, it } from 'vitest';
import type { Alert, AlertRecord } from '../../src/api/types';
import { contentProblems, currentContent, updateBody, type Content } from '../../src/lib/alertContent';

const base: Content = { level: 'advisory', titleEn: 'Flood warning', titleNe: '', bodyEn: 'Move to higher ground.', bodyNe: '', instrEn: '', instrNe: '' };
const record = (over: Partial<AlertRecord>): AlertRecord => ({
  id: 'a', kind: 'alert', level: 'advisory', status: 'active', zone: { id: 'z', title: 'Zone', hazardType: 'flood', severity: 'high' },
  title: { en: 'Flood warning' }, body: { en: 'Move to higher ground.' }, informDistrictCodes: [], issuedBy: { id: 'u', name: 'A' },
  issuedAt: '2026-12-29T00:00:00Z', expiresAt: '2026-12-30T00:00:00Z', audience: { inside: 1, outside: 0 }, ...over,
});

describe('alert content rules', () => {
  it('requires English headline and message; Nepali is optional', () => {
    expect(contentProblems(base)).toEqual({});
    expect(contentProblems({ ...base, titleEn: '' }).titleEn).toBeDefined();
    expect(contentProblems({ ...base, bodyEn: 'x' }).bodyEn).toBeDefined();
    expect(contentProblems({ ...base, titleNe: 'x' }).titleNe).toBeDefined();
    expect(contentProblems({ ...base, instrNe: 'केही निर्देशन' }).instrEn).toBeDefined();
  });

  it('treats the latest update as the content in force', () => {
    const alert: Alert = { ...record({}), history: [record({ id: 'u1', kind: 'update', body: { en: 'Bridge closed.' } }), record({ id: 'u2', kind: 'update', level: 'critical', title: { en: 'Evacuate now', ne: 'तुरुन्त सर्नुहोस्' }, body: { en: 'Bridge closed.' } }), record({ id: 'c', kind: 'cancellation' })] };
    expect(currentContent(alert)).toMatchObject({ level: 'critical', titleEn: 'Evacuate now', titleNe: 'तुरुन्त सर्नुहोस्', bodyEn: 'Bridge closed.' });
  });

  it('always sends the complete content in an update, so earlier updates are never undone', () => {
    const now = { ...base, bodyEn: 'Bridge closed.' };
    const body = updateBody({ ...now, titleEn: 'New headline' }, now);
    expect(body).toEqual({ title: { en: 'New headline' }, body: { en: 'Bridge closed.' } });
  });

  it('adds the explicit confirmation for critical updates', () => {
    expect(updateBody({ ...base, level: 'critical' }, base)).toMatchObject({ level: 'critical', confirm: true });
    const critical = { ...base, level: 'critical' as const };
    expect(updateBody({ ...critical, bodyEn: 'Changed text.' }, critical)).toMatchObject({ confirm: true });
    expect(updateBody({ ...critical, bodyEn: 'Changed text.' }, critical)).not.toHaveProperty('level');
  });
});
