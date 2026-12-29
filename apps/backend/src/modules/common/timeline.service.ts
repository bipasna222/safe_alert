import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import type { GeoPoint } from './geojson.schema.js';
import { CaseUpdateModel, type ICaseUpdate } from '../police/caseUpdate.model.js';
import type { UserRole } from '../users/user.constants.js';

export interface TimelineInput {
  subjectType: ICaseUpdate['subjectType'];
  subjectId: Types.ObjectId;
  type: ICaseUpdate['type'];
  author?: { id: Types.ObjectId; role: UserRole };
  fromStatus?: string;
  toStatus?: string;
  note?: string;
  visibility?: ICaseUpdate['visibility'];
  location?: GeoPoint;
  accuracyMeters?: number;
}

/**
 * Appends an entry to a report/case timeline. The timeline is a secondary record of a change
 * that has already been saved, so a failure here is logged but never turns a successful
 * action into an error response. (With a replica set this becomes one transaction.)
 */
export function createTimeline(ctx: AppContext) {
  return async function addTimeline(entry: TimelineInput): Promise<void> {
    try {
      await CaseUpdateModel.create({
        subjectType: entry.subjectType,
        subjectId: entry.subjectId,
        type: entry.type,
        ...(entry.author ? { author: entry.author.id, authorRole: entry.author.role } : {}),
        ...(entry.fromStatus ? { fromStatus: entry.fromStatus } : {}),
        ...(entry.toStatus ? { toStatus: entry.toStatus } : {}),
        ...(entry.note ? { note: entry.note } : {}),
        visibility: entry.visibility ?? 'internal',
        ...(entry.location ? { location: entry.location } : {}),
        ...(entry.accuracyMeters === undefined ? {} : { accuracyMeters: entry.accuracyMeters }),
      });
    } catch (error) {
      ctx.logger.error(
        { err: error, subject: String(entry.subjectId) },
        'failed to write timeline entry',
      );
    }
  };
}

export type AddTimeline = ReturnType<typeof createTimeline>;
