import { trusted, type QueryFilter } from 'mongoose';
import type { z } from 'zod';
import type { AuthContext } from '../../middleware/authenticate.js';
import { paginate } from '../../utils/pagination.js';
import { POLICE_ROLES, GOVERNMENT_ROLES, type UserRole } from '../users/user.constants.js';
import { toAuditDto } from './audit.dto.js';
import { auditRequest, recordAudit } from './audit.service.js';
import { AuditLogModel, type IAuditLog } from './auditLog.model.js';
import type { listAuditQuerySchema } from './audit.validation.js';

/**
 * What each organisation may read of the audit log (SRS §3.3, "own organisation"):
 *  - Government Admin: entries by government staff and police admins, plus system entries
 *    and failed sign-ins by unknown accounts (security oversight);
 *  - Police Admin: entries by police staff.
 * Citizen-side entries are not exposed through any API.
 */
function scopeFor(role: UserRole): QueryFilter<IAuditLog> {
  if (role === 'government_admin') {
    return {
      $or: [
        { actorRole: trusted({ $in: [...GOVERNMENT_ROLES, 'police_admin'] }) },
        { actorRole: trusted({ $exists: false }) },
      ],
    };
  }
  return { actorRole: trusted({ $in: POLICE_ROLES }) };
}

export const auditReadService = {
  async list(
    auth: AuthContext,
    query: z.output<typeof listAuditQuerySchema>,
    meta: { ip?: string; userAgent?: string; requestId?: string },
  ) {
    const filter: QueryFilter<IAuditLog> = { $and: [scopeFor(auth.role)] };
    if (query.action) {
      filter.action = query.action.includes('.')
        ? query.action
        : trusted({ $regex: `^${query.action}\\.` });
    }
    if (query.actorId) filter.actor = query.actorId;
    if (query.targetType) filter.targetType = query.targetType;
    if (query.targetId) filter.targetId = query.targetId;
    if (query.outcome) filter.outcome = query.outcome;
    if (query.from || query.to) {
      filter.createdAt = trusted({
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.to ? { $lt: query.to } : {}),
      });
    }

    const page = await paginate(AuditLogModel, filter, query);
    // Reading the log is itself a sensitive action (SECURITY §6).
    await recordAudit({
      action: 'audit.view',
      actor: { id: auth.userId, role: auth.role },
      summary: `Viewed ${page.items.length} audit entries`,
      request: auditRequest(meta),
    });
    return { items: page.items.map(toAuditDto), meta: page.meta };
  },
};
