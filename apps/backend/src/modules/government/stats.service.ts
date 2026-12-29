import { trusted } from 'mongoose';
import type { AppContext } from '../../context.js';
import { AlertModel } from '../alerts/alert.model.js';
import { DisasterReportModel } from '../reports/disasterReport.model.js';
import { AffectedAreaModel } from '../zones/affectedArea.model.js';

const PENDING = ['submitted', 'under_review', 'needs_info'];
const DAYS = 14;

/** Dashboard numbers. All counts; nothing here identifies a citizen. */
export function createStatsService(ctx: AppContext) {
  return {
    async get() {
      const now = ctx.now();
      const since = new Date(now.getTime() - DAYS * 24 * 3600_000);
      const [byStatus, daily, zoneRows, activeAlerts, alertsToday] = await Promise.all([
        DisasterReportModel.aggregate<{ _id: string; n: number }>([
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]),
        DisasterReportModel.aggregate<{ _id: string; n: number }>([
          { $match: { createdAt: { $gte: since } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: '$createdAt',
                  timezone: 'Asia/Kathmandu',
                },
              },
              n: { $sum: 1 },
            },
          },
        ]),
        AffectedAreaModel.aggregate<{ _id: string; n: number }>([
          { $group: { _id: '$status', n: { $sum: 1 } } },
        ]),
        AlertModel.countDocuments({
          kind: 'alert',
          status: 'issued',
          expiresAt: trusted({ $gt: now }),
        }),
        AlertModel.countDocuments({
          kind: 'alert',
          issuedAt: trusted({ $gte: new Date(now.getTime() - 24 * 3600_000) }),
        }),
      ]);
      const n = (rows: { _id: string; n: number }[], key: string) =>
        rows.find((r) => r._id === key)?.n ?? 0;
      const activeZones = await AffectedAreaModel.countDocuments({
        status: 'approved',
        validUntil: trusted({ $gt: now }),
      });

      const series: { date: string; count: number }[] = [];
      for (let i = DAYS - 1; i >= 0; i--) {
        const day = new Date(now.getTime() - i * 24 * 3600_000).toLocaleDateString('en-CA', {
          timeZone: 'Asia/Kathmandu',
        });
        series.push({ date: day, count: daily.find((d) => d._id === day)?.n ?? 0 });
      }
      return {
        reports: {
          total: byStatus.reduce((sum, r) => sum + r.n, 0),
          pending: PENDING.reduce((sum, s) => sum + n(byStatus, s), 0),
          verified: n(byStatus, 'verified'),
          rejected: n(byStatus, 'rejected'),
          resolved: n(byStatus, 'resolved'),
          duplicate: n(byStatus, 'duplicate'),
          cancelled: n(byStatus, 'cancelled'),
          byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.n])),
        },
        reportsPerDay: series,
        zones: {
          active: activeZones,
          pendingApproval: n(zoneRows, 'pending_approval'),
          drafts: n(zoneRows, 'draft'),
        },
        alerts: { active: activeAlerts, last24Hours: alertsToday },
        generatedAt: now.toISOString(),
      };
    },
  };
}
