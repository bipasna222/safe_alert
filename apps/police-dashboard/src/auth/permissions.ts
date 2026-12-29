import type { Me, Permission } from '../api/types';

/**
 * UI-side permission check. The list comes from the server (`GET /me` → `permissions`), so there
 * is no second copy of the permission table to drift. This only decides what to SHOW; the API
 * enforces every rule, including station scope and "only your own assignments".
 */
export const can = (me: Pick<Me, 'permissions'> | null | undefined, permission: Permission): boolean => Boolean(me?.permissions.includes(permission));

/** The police dashboard is for police staff; government roles share the staff login endpoint but not this app. */
export const isPoliceRole = (role: string): boolean => role === 'police_admin' || role === 'dispatcher' || role === 'police_officer';
export const isOfficer = (me: Pick<Me, 'role'> | null | undefined): boolean => me?.role === 'police_officer';

export const ROLE_LABEL: Record<string, string> = { police_admin: 'Police Admin', dispatcher: 'Dispatcher', police_officer: 'Police Officer' };
