import { describe, expect, it } from 'vitest';
import { normalizePhone } from '../../src/utils/phone.js';
import { canProvisionRole, provisionableRoles } from '../../src/modules/users/roles.js';
import { USER_ROLES, ROLE_ORG } from '../../src/modules/users/user.constants.js';
import { assertTransition, canTransition } from '../../src/utils/stateMachine.js';
import { CASE_TRANSITIONS } from '../../src/modules/police/policeCase.model.js';
import { AREA_TRANSITIONS } from '../../src/modules/zones/affectedArea.model.js';
import { ConflictError } from '../../src/errors/AppError.js';

describe('normalizePhone', () => {
  it.each([
    ['9841234567', '+9779841234567'],
    ['984-123-4567', '+9779841234567'],
    ['+977 984 1234567', '+9779841234567'],
    ['00977 9841234567', '+9779841234567'],
    ['+44 20 7946 0958', '+442079460958'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});

describe('role provisioning (separation of duties)', () => {
  it('nobody can provision a citizen (citizens self-register)', () => {
    for (const actor of USER_ROLES) expect(canProvisionRole(actor, 'citizen')).toBe(false);
  });

  it('citizens, verifiers, dispatchers and officers cannot provision anyone', () => {
    for (const actor of [
      'citizen',
      'government_verifier',
      'dispatcher',
      'police_officer',
    ] as const) {
      expect(provisionableRoles(actor)).toEqual([]);
    }
  });

  it('police admins create only dispatchers and officers', () => {
    expect(provisionableRoles('police_admin')).toEqual(['dispatcher', 'police_officer']);
    expect(canProvisionRole('police_admin', 'police_admin')).toBe(false);
    expect(canProvisionRole('police_admin', 'government_verifier')).toBe(false);
  });

  it('government admins create government staff and police admins (decision D6), never police field staff', () => {
    expect(canProvisionRole('government_admin', 'government_verifier')).toBe(true);
    expect(canProvisionRole('government_admin', 'police_admin')).toBe(true);
    expect(canProvisionRole('government_admin', 'dispatcher')).toBe(false);
    expect(canProvisionRole('government_admin', 'police_officer')).toBe(false);
  });

  it('every role maps to exactly one organisation', () => {
    expect(Object.keys(ROLE_ORG).sort()).toEqual([...USER_ROLES].sort());
  });
});

describe('state machines', () => {
  it('police case follows the dispatch workflow', () => {
    expect(canTransition(CASE_TRANSITIONS, 'new', 'triaged')).toBe(true);
    expect(canTransition(CASE_TRANSITIONS, 'new', 'closed')).toBe(false);
    expect(canTransition(CASE_TRANSITIONS, 'resolved', 'closed')).toBe(true);
    expect(canTransition(CASE_TRANSITIONS, 'rejected', 'triaged')).toBe(false);
  });

  it('an affected area cannot skip approval', () => {
    expect(canTransition(AREA_TRANSITIONS, 'draft', 'approved')).toBe(false);
    expect(() => assertTransition(AREA_TRANSITIONS, 'draft', 'approved', 'Affected area')).toThrow(
      ConflictError,
    );
  });

  it('a no-op transition is always allowed', () => {
    expect(canTransition(AREA_TRANSITIONS, 'lifted', 'lifted')).toBe(true);
  });
});
