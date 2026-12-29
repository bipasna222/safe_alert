/**
 * Roles and organisations (SRS §2).
 *
 * `orgType` is *derived* from `role` and set by the server; it is never accepted from a
 * client. Public registration can only ever produce `citizen`.
 */

export const USER_ROLES = [
  'citizen',
  'government_admin',
  'government_verifier',
  'police_admin',
  'dispatcher',
  'police_officer',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ORG_TYPES = ['citizen', 'government', 'police'] as const;
export type OrgType = (typeof ORG_TYPES)[number];

export const ROLE_ORG: Readonly<Record<UserRole, OrgType>> = {
  citizen: 'citizen',
  government_admin: 'government',
  government_verifier: 'government',
  police_admin: 'police',
  dispatcher: 'police',
  police_officer: 'police',
};

export const STAFF_ROLES = USER_ROLES.filter((role) => role !== 'citizen') as readonly UserRole[];
export const GOVERNMENT_ROLES = USER_ROLES.filter(
  (role) => ROLE_ORG[role] === 'government',
) as readonly UserRole[];
export const POLICE_ROLES = USER_ROLES.filter(
  (role) => ROLE_ORG[role] === 'police',
) as readonly UserRole[];

export const USER_STATUSES = ['active', 'disabled', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const LANGUAGES = ['ne', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
