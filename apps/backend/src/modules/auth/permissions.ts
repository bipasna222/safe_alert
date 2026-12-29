import type { UserRole } from '../users/user.constants.js';

/**
 * Role → permission table (SRS §3 permission matrix, implemented).
 *
 * This is the ONLY place that decides which role may do what. Routes declare the permission
 * they need; the middleware looks it up here. Anything not listed is denied (default-deny).
 *
 * Permissions answer "may this role perform this kind of action at all?". Row-level questions
 * ("…on THIS record?") are answered in services: stations for dispatchers, assignments for
 * officers, ownership for citizens. Failing a row-level check returns 404, not 403, so the
 * existence of other people's records is not revealed.
 */

export const PERMISSIONS = [
  // Citizen reporting
  'report:create',
  'report:read_own',
  'report:cancel_own',
  // Government verification
  'disaster_report:review',
  'disaster_report:verify',
  'reporter:reveal_government',
  // Police dispatch
  'police_case:read',
  'police_case:triage',
  'police_case:assign',
  'police_case:close',
  'police_case:field_update',
  'police_case:note',
  'reporter:reveal_police',
  'officer:read_availability',
  'officer:update_own_duty',
  'officer:track', // live position of officers on an active assignment, per case, audited
  'police_dashboard:read',
  // Stations & staff
  'station:read',
  'station:manage',
  'staff:manage',
  // Hazard zones, alerts and the government dashboard
  'dashboard:read',
  'zone:read',
  'zone:draft',
  'zone:approve',
  'alert:read',
  'alert:issue',
  // Oversight
  'audit:read',
  // Citizens' own location (alert targeting, consent-based)
  'location:update_own',
  // Everyone signed in
  'notification:read_own',
  'device:register',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const EVERY_SIGNED_IN_USER: readonly Permission[] = ['notification:read_own', 'device:register'];

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  citizen: [
    'report:create',
    'report:read_own',
    'report:cancel_own',
    'location:update_own',
    ...EVERY_SIGNED_IN_USER,
  ],

  government_admin: [
    'disaster_report:review',
    'disaster_report:verify',
    'reporter:reveal_government',
    'station:read',
    'station:manage', // deviation from SRS §3.3: needed so the root admin can seed stations
    'staff:manage',
    'dashboard:read',
    'zone:read',
    'zone:draft',
    'zone:approve', // four-eyes: never on one's own draft (enforced in the service and model)
    'alert:read',
    'alert:issue',
    'audit:read',
    ...EVERY_SIGNED_IN_USER,
  ],

  government_verifier: [
    'disaster_report:review',
    'disaster_report:verify',
    'dashboard:read',
    'zone:read',
    'zone:draft',
    'alert:read',
    ...EVERY_SIGNED_IN_USER,
  ],

  police_admin: [
    'police_case:read',
    'police_case:triage',
    'police_case:assign',
    'police_case:close',
    'police_case:note',
    'reporter:reveal_police',
    'officer:read_availability',
    'officer:update_own_duty',
    'officer:track',
    'police_dashboard:read',
    'station:read',
    'station:manage',
    'staff:manage',
    'audit:read',
    ...EVERY_SIGNED_IN_USER,
  ],

  dispatcher: [
    'police_case:read',
    'police_case:triage',
    'police_case:assign',
    'police_case:close',
    'police_case:note',
    'reporter:reveal_police',
    'officer:read_availability',
    'officer:update_own_duty',
    'officer:track',
    'police_dashboard:read',
    'station:read',
    ...EVERY_SIGNED_IN_USER,
  ],

  police_officer: [
    'police_case:read', // scoped to own assignments
    'police_case:field_update',
    'police_case:note',
    'reporter:reveal_police', // scoped to own assignments
    'officer:update_own_duty',
    'station:read',
    ...EVERY_SIGNED_IN_USER,
  ],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function rolesWithPermission(permission: Permission): UserRole[] {
  return (Object.keys(ROLE_PERMISSIONS) as UserRole[]).filter((role) =>
    hasPermission(role, permission),
  );
}
