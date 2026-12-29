import { trusted, type QueryFilter, type Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { AuthContext } from '../../middleware/authenticate.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../errors/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { auditRequest, recordAudit } from '../audit/audit.service.js';
import { createAuthService } from '../auth/auth.service.js';
import { generateTemporaryPassword } from '../auth/password.service.js';
import { GovernmentAuthorityModel } from '../government/governmentAuthority.model.js';
import { PoliceOfficerModel } from '../police/policeOfficer.model.js';
import { PoliceStationModel } from '../police/policeStation.model.js';
import { getStationScope, includesId } from '../police/scope.js';
import { canProvisionRole, provisionableRoles } from '../users/roles.js';
import { UserModel, type IUser } from '../users/user.model.js';
import type { staffSchema } from './staff.dto.js';
import type {
  createStaffBodySchema,
  listStaffQuerySchema,
  staffStatusBodySchema,
} from './staff.validation.js';

type Meta = { ip?: string; userAgent?: string; requestId?: string };
type StaffDto = z.output<typeof staffSchema>;
type UserRow = Pick<
  IUser,
  'role' | 'displayName' | 'email' | 'status' | 'mustChangePassword' | 'lastLoginAt' | 'createdAt'
> & { _id: Types.ObjectId };

/**
 * Staff account management.
 *
 * Who may create which role is decided by `canProvisionRole` (separation of duties). On top
 * of that, a Police Admin is confined to their own stations: they cannot create, list,
 * disable or reset anybody outside them. Anything outside the caller's reach is reported as
 * "not found" so account existence is not revealed.
 */
export function createStaffService(ctx: AppContext) {
  const authService = createAuthService(ctx);

  async function toDtos(rows: UserRow[]): Promise<StaffDto[]> {
    const ids = rows.map((row) => row._id);
    const [authorities, officers] = await Promise.all([
      GovernmentAuthorityModel.find({ user: trusted({ $in: ids }) }).lean(),
      PoliceOfficerModel.find({ user: trusted({ $in: ids }) }).lean(),
    ]);
    return rows.map((row) => {
      const authority = authorities.find((a) => String(a.user) === String(row._id));
      const officer = officers.find((o) => String(o.user) === String(row._id));
      return {
        id: String(row._id),
        role: row.role,
        displayName: row.displayName,
        email: row.email ?? '',
        status: row.status,
        mustChangePassword: row.mustChangePassword,
        ...(row.lastLoginAt ? { lastLoginAt: row.lastLoginAt.toISOString() } : {}),
        createdAt: row.createdAt.toISOString(),
        ...(authority
          ? {
              authority: {
                authorityName: authority.authorityName,
                level: authority.level,
                designation: authority.designation,
                ...(authority.employeeId ? { employeeId: authority.employeeId } : {}),
                districtCodes: authority.districtCodes,
              },
            }
          : {}),
        ...(officer
          ? {
              police: {
                stationIds: officer.stationIds.map(String),
                badgeNumber: officer.badgeNumber,
                ...(officer.rank ? { rank: officer.rank } : {}),
                dutyStatus: officer.dutyStatus,
              },
            }
          : {}),
      };
    });
  }

  /** Loads a staff user the actor is allowed to manage, or throws 404. */
  async function loadManageable(auth: AuthContext, id: string): Promise<UserRow> {
    const target = await UserModel.findById(id)
      .select('role displayName email status mustChangePassword lastLoginAt createdAt')
      .lean();
    const notFound = () => new NotFoundError('Staff account not found', 'STAFF_NOT_FOUND');
    if (!target || String(target._id) === String(auth.userId)) throw notFound(); // nobody manages themselves here
    if (!canProvisionRole(auth.role, target.role)) throw notFound();
    if (auth.role === 'police_admin') {
      const scope = await getStationScope(auth.userId);
      const profile = await PoliceOfficerModel.findOne({ user: target._id })
        .select('stationIds')
        .lean();
      if (!profile || !profile.stationIds.some((s) => includesId(scope, s))) throw notFound();
    }
    return target;
  }

  return {
    async create(auth: AuthContext, input: z.output<typeof createStaffBodySchema>, meta: Meta) {
      if (!canProvisionRole(auth.role, input.role)) {
        throw new ForbiddenError(
          `Your role may not create ${input.role} accounts`,
          'ROLE_NOT_PROVISIONABLE',
        );
      }

      if (input.police) {
        const stationIds = input.police.stationIds;
        if (new Set(stationIds).size !== stationIds.length) {
          throw new ValidationError('stationIds must not contain duplicates', [
            {
              location: 'body',
              path: 'police.stationIds',
              message: 'duplicate ids',
              code: 'custom',
            },
          ]);
        }
        const existing = await PoliceStationModel.countDocuments({
          _id: trusted({ $in: stationIds }),
          status: 'active',
        });
        if (existing !== stationIds.length) {
          throw new ValidationError('One or more stations do not exist or are inactive', [
            {
              location: 'body',
              path: 'police.stationIds',
              message: 'unknown station',
              code: 'STATION_NOT_FOUND',
            },
          ]);
        }
        if (auth.role === 'police_admin') {
          const scope = await getStationScope(auth.userId);
          if (!stationIds.every((id) => includesId(scope, id))) {
            throw new ForbiddenError(
              'You can only assign staff to your own stations',
              'STATION_OUT_OF_SCOPE',
            );
          }
        }
      }

      const temporaryPassword = generateTemporaryPassword();
      const user = await UserModel.create({
        role: input.role,
        email: input.email,
        displayName: input.displayName,
        ...(input.language ? { language: input.language } : {}),
        passwordHash: await ctx.passwords.hash(temporaryPassword),
        mustChangePassword: true,
        passwordChangedAt: ctx.now(),
        createdBy: auth.userId,
      });

      try {
        if (input.authority)
          await GovernmentAuthorityModel.create({ user: user._id, ...input.authority });
        if (input.police) {
          await PoliceOfficerModel.create({
            user: user._id,
            stationIds: input.police.stationIds,
            badgeNumber: input.police.badgeNumber,
            ...(input.police.rank ? { rank: input.police.rank } : {}),
          });
        }
      } catch (error) {
        // No multi-document transaction on a standalone MongoDB: undo the half-created account.
        await UserModel.deleteOne({ _id: user._id });
        throw error;
      }

      await recordAudit({
        action: 'staff.create',
        actor: { id: auth.userId, role: auth.role },
        target: { type: 'User', id: user._id },
        summary: `Created ${input.role} account`,
        request: auditRequest(meta),
      });
      const [staff] = await toDtos([user.toObject()]);
      return { staff: staff as StaffDto, temporaryPassword };
    },

    async list(auth: AuthContext, query: z.output<typeof listStaffQuerySchema>) {
      // A caller manages exactly the roles they are allowed to provision (separation of duties).
      const visibleRoles = provisionableRoles(auth.role).filter(
        (role) => !query.role || role === query.role,
      );
      const filter: QueryFilter<IUser> = { role: trusted({ $in: visibleRoles }) };
      if (auth.role === 'police_admin') {
        const scope = await getStationScope(auth.userId);
        const colleagues = await PoliceOfficerModel.find({ stationIds: trusted({ $in: scope }) })
          .select('user')
          .lean();
        filter._id = trusted({ $in: colleagues.map((c) => c.user) });
      }
      if (query.status) filter.status = query.status;

      const page = await paginate(UserModel, filter, query, {
        select: {
          role: 1,
          displayName: 1,
          email: 1,
          status: 1,
          mustChangePassword: 1,
          lastLoginAt: 1,
          createdAt: 1,
        },
      });
      return { items: await toDtos(page.items), meta: page.meta };
    },

    async setStatus(
      auth: AuthContext,
      id: string,
      input: z.output<typeof staffStatusBodySchema>,
      meta: Meta,
    ) {
      const target = await loadManageable(auth, id);
      if (target.status === input.status) {
        throw new ConflictError(`The account is already ${input.status}`, 'NO_CHANGE');
      }
      await UserModel.updateOne(
        { _id: target._id },
        { $set: { status: input.status, statusReason: input.reason } },
      );
      if (input.status === 'disabled') {
        // Takes effect immediately: every live session and device of that person ends.
        await authService.revokeSessions(target._id, 'account_disabled');
        await authService.deactivateDevices(target._id);
      }
      await recordAudit({
        action: input.status === 'disabled' ? 'staff.disable' : 'staff.enable',
        actor: { id: auth.userId, role: auth.role },
        target: { type: 'User', id: target._id },
        summary: `${input.status === 'disabled' ? 'Disabled' : 'Re-enabled'} ${target.role} account`,
        request: auditRequest(meta),
      });
      const [staff] = await toDtos([{ ...target, status: input.status }]);
      return staff as StaffDto;
    },

    async resetPassword(auth: AuthContext, id: string, meta: Meta) {
      const target = await loadManageable(auth, id);
      const temporaryPassword = generateTemporaryPassword();
      await UserModel.updateOne(
        { _id: target._id },
        {
          $set: {
            passwordHash: await ctx.passwords.hash(temporaryPassword),
            mustChangePassword: true,
            passwordChangedAt: ctx.now(),
            failedLoginCount: 0,
          },
          $unset: { lockedUntil: 1 },
        },
      );
      await authService.revokeSessions(target._id, 'admin_reset');
      await authService.deactivateDevices(target._id);
      await recordAudit({
        action: 'staff.reset_password',
        actor: { id: auth.userId, role: auth.role },
        target: { type: 'User', id: target._id },
        summary: `Reset password of ${target.role} account`,
        request: auditRequest(meta),
      });
      return { temporaryPassword };
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
