import { disasterReport, policeReport } from '@/test/fixtures';
import { mergeReportSources } from './merge';

const d = (iso: string) => disasterReport({ createdAt: iso });
const p = (iso: string) => policeReport({ createdAt: iso });

describe('merging my disaster reports and police cases', () => {
  it('interleaves newest first when both lists are complete', () => {
    const merged = mergeReportSources({ items: [d('2026-12-05T00:00:00Z'), d('2026-12-01T00:00:00Z')], hasMore: false }, { items: [p('2026-12-03T00:00:00Z')], hasMore: false });
    expect(merged.items.map((r) => r.createdAt.slice(8, 10))).toEqual(['05', '03', '01']);
    expect(merged).toMatchObject({ needs: [], hasMore: false });
  });

  it('holds back items that an unloaded page of the other list could precede', () => {
    // Police has more pages; its oldest loaded item is Dec 10. A disaster report from Dec 2
    // cannot be shown yet: police cases from Dec 3–9 may still be on the next page.
    const merged = mergeReportSources({ items: [d('2026-12-12T00:00:00Z'), d('2026-12-02T00:00:00Z')], hasMore: false }, { items: [p('2026-12-11T00:00:00Z'), p('2026-12-10T00:00:00Z')], hasMore: true });
    expect(merged.items.map((r) => r.createdAt.slice(8, 10))).toEqual(['12', '11', '10']);
    expect(merged.needs).toEqual(['police']);
    expect(merged.hasMore).toBe(true);
  });

  it('a list with more pages but nothing loaded blocks until it loads', () => {
    const merged = mergeReportSources({ items: [d('2026-12-12T00:00:00Z')], hasMore: false }, { items: [], hasMore: true });
    expect(merged.items).toEqual([]);
    expect(merged.needs).toEqual(['police']);
  });
});
