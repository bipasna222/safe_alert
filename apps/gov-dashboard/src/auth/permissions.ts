import type { Me, Permission } from '../api/types';

/**
 * UI-side permission check. The list comes from the server (`GET /me` → `permissions`), so
 * there is no second copy of the permission table to drift. This only decides what to SHOW;
 * the API enforces every rule regardless.
 */
export const can = (me: Pick<Me, 'permissions'> | null | undefined, permission: Permission): boolean => Boolean(me?.permissions.includes(permission));

/** The dashboard is for government staff; police roles share the staff login endpoint but not this app. */
export const isGovernmentRole = (role: string): boolean => role === 'government_admin' || role === 'government_verifier';

export const ROLE_LABEL: Record<string, string> = {
  government_admin: 'Government Admin',
  government_verifier: 'Government Verifier',
};
