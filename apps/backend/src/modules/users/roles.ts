import {
  GOVERNMENT_ROLES,
  POLICE_ROLES,
  ROLE_ORG,
  STAFF_ROLES,
  type UserRole,
} from './user.constants.js';

/**
 * Role management rules (separation of duties, SRS §2 SD-2/SD-3 and decision D6).
 *
 * Who may provision which staff role. Everything not listed is denied. There is deliberately
 * NO entry that allows creating a `citizen` here (citizens self-register) and none that
 * allows anyone to create a `government_admin` other than an existing `government_admin`
 * (the very first one is created by the operator CLI, never over HTTP).
 */
const PROVISIONING_RULES: Readonly<Partial<Record<UserRole, readonly UserRole[]>>> = {
  government_admin: ['government_admin', 'government_verifier', 'police_admin'],
  police_admin: ['dispatcher', 'police_officer'],
};

/** Can a user holding `actor` create an account with role `target`? */
export function canProvisionRole(actor: UserRole, target: UserRole): boolean {
  return PROVISIONING_RULES[actor]?.includes(target) ?? false;
}

export function provisionableRoles(actor: UserRole): readonly UserRole[] {
  return PROVISIONING_RULES[actor] ?? [];
}

export const isStaffRole = (role: UserRole): boolean => STAFF_ROLES.includes(role);
export const isGovernmentRole = (role: UserRole): boolean => GOVERNMENT_ROLES.includes(role);
export const isPoliceRole = (role: UserRole): boolean => POLICE_ROLES.includes(role);
export const organisationOf = (role: UserRole) => ROLE_ORG[role];
