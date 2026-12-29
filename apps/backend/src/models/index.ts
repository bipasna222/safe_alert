import mongoose from 'mongoose';

/**
 * Central model registry. Importing this module registers every Mongoose model (needed so
 * `syncIndexes` and populate see them all) and re-exports them for convenience.
 */
export { UserModel } from '../modules/users/user.model.js';
export { GovernmentAuthorityModel } from '../modules/government/governmentAuthority.model.js';
export { PoliceStationModel } from '../modules/police/policeStation.model.js';
export { PoliceOfficerModel } from '../modules/police/policeOfficer.model.js';
export { PoliceCaseModel } from '../modules/police/policeCase.model.js';
export { AssignmentModel } from '../modules/police/assignment.model.js';
export { CaseUpdateModel } from '../modules/police/caseUpdate.model.js';
export { DisasterReportModel } from '../modules/reports/disasterReport.model.js';
export { AffectedAreaModel } from '../modules/zones/affectedArea.model.js';
export { DeviceTokenModel } from '../modules/notifications/deviceToken.model.js';
export { NotificationModel } from '../modules/notifications/notification.model.js';
export { AuditLogModel } from '../modules/audit/auditLog.model.js';
export { UserLocationModel } from '../modules/users/userLocation.model.js';
export { AlertModel } from '../modules/alerts/alert.model.js';
export { SessionModel } from '../modules/auth/session.model.js';
export { PasswordResetModel } from '../modules/auth/passwordReset.model.js';
export { Counter } from '../modules/common/counter.model.js';

/** Builds/updates indexes of every registered model. Used by `npm run db:sync-indexes`. */
export async function syncAllIndexes(): Promise<void> {
  for (const name of mongoose.modelNames()) {
    await mongoose.model(name).syncIndexes();
  }
}
