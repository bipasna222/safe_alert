import type { DisasterReport, PoliceReport, Report } from '@/api';

/**
 * "All my reports" merges two independently paginated, newest-first lists (disaster reports
 * and police cases). An item can only be shown once nothing older-but-unloaded from the OTHER
 * list could belong above it, so the merged list is cut at a horizon:
 *
 *   horizon = the newest "oldest loaded item" among lists that still have more pages.
 *
 * Everything at or after the horizon is in its final order. Scrolling further loads the next
 * page of the list(s) holding the horizon back.
 */

export interface SourceState<T> {
  items: T[];
  hasMore: boolean;
}

export interface MergedPage {
  items: Report[];
  /** Lists that must load another page before more items can be shown. */
  needs: ('disaster' | 'police')[];
  hasMore: boolean;
}

const time = (report: Report) => Date.parse(report.createdAt);

export function mergeReportSources(disaster: SourceState<DisasterReport>, police: SourceState<PoliceReport>): MergedPage {
  const sources = [
    { kind: 'disaster' as const, ...disaster },
    { kind: 'police' as const, ...police },
  ];

  let horizon = -Infinity;
  for (const source of sources) {
    if (!source.hasMore) continue;
    const last = source.items[source.items.length - 1];
    // A list with more pages but nothing loaded blocks everything until it loads.
    const oldest = last ? time(last) : Infinity;
    horizon = Math.max(horizon, oldest);
  }

  const all: Report[] = [...disaster.items, ...police.items];
  all.sort((a, b) => time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const items = all.filter((report) => time(report) >= horizon);

  const needs = sources
    .filter((source) => {
      if (!source.hasMore) return false;
      const last = source.items[source.items.length - 1];
      return !last || time(last) === horizon;
    })
    .map((source) => source.kind);

  return { items, needs, hasMore: disaster.hasMore || police.hasMore };
}
