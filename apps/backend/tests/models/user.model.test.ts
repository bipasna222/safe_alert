import { trusted } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { UserModel } from '../../src/modules/users/user.model.js';
import { normalizeError } from '../../src/middleware/errorHandler.js';
import { FAKE_BCRYPT_HASH, createCitizen, createStaff } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

describe('User model', () => {
  it('derives orgType from role and ignores a client-supplied orgType', async () => {
    const staff = await createStaff('dispatcher', { orgType: 'government' });
    expect(staff.orgType).toBe('police');
  });

  it('gives citizens a pseudonym and normalises their phone to E.164', async () => {
    const citizen = await createCitizen({ phone: '984-111-2233' });
    expect(citizen.phone).toBe('+9779841112233');
    expect(citizen.pseudonym).toMatch(/^Citizen-[0-9A-F]{10}$/);
  });

  it('requires a phone for citizens and an email for staff', async () => {
    await expect(
      UserModel.create({
        role: 'citizen',
        passwordHash: FAKE_BCRYPT_HASH,
        displayName: 'No Phone',
      }),
    ).rejects.toThrow(/phone is required/);
    await expect(
      UserModel.create({
        role: 'police_admin',
        passwordHash: FAKE_BCRYPT_HASH,
        displayName: 'No Email',
      }),
    ).rejects.toThrow(/email is required/);
  });

  it('refuses anything that is not a bcrypt hash (no plain-text passwords)', async () => {
    await expect(createCitizen({ passwordHash: 'hunter2hunter2' })).rejects.toThrow(/bcrypt/);
  });

  it('rejects unknown roles', async () => {
    await expect(createCitizen({ role: 'super_admin' })).rejects.toThrow(/role/);
  });

  it('prevents duplicate phones even when written differently, and maps it to 409', async () => {
    await createCitizen({ phone: '9841234567' });
    const error = await createCitizen({ phone: '+977 984 1234567' }).catch((e: unknown) => e);
    const normalized = normalizeError(error);
    expect(normalized.status).toBe(409);
    expect(normalized.details).toEqual({ fields: ['phone'] });
  });

  it('prevents duplicate emails case-insensitively', async () => {
    await createStaff('government_admin', { email: 'Admin@Gov.np' });
    await expect(
      createStaff('government_verifier', { email: 'admin@gov.np' }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('allows many users without email/phone (partial unique index, not sparse)', async () => {
    await createCitizen();
    await createCitizen();
    expect(await UserModel.countDocuments({ email: trusted({ $exists: false }) })).toBe(2);
  });

  it('never returns the password hash or MFA secret by default or in JSON', async () => {
    const created = await createStaff('government_admin', {
      mfa: { enabled: true, secretEncrypted: 'enc' },
    });
    const loaded = await UserModel.findById(created._id);
    const json = JSON.stringify(loaded);
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('secretEncrypted');
    expect(loaded?.toJSON()).toHaveProperty('id', String(created._id));
  });

  it('neutralises NoSQL operator injection in filters (sanitizeFilter)', async () => {
    await createCitizen();
    // Simulates a raw `{ "phone": { "$ne": null } }` JSON body reaching a query by mistake.
    const injected = JSON.parse('{"phone":{"$ne":null}}') as Record<string, unknown>;
    const outcome = await UserModel.findOne(injected).then(
      (found) => ({ found }),
      (error: unknown) => ({ error }),
    );
    // The operator is neutralised: it must never match the existing user, and the failure
    // must surface through the central handler as a 400, not a 500.
    expect(outcome).not.toHaveProperty('found');
    expect(normalizeError((outcome as { error: unknown }).error)).toMatchObject({
      status: 400,
      code: 'INVALID_PARAMETER',
    });
  });

  it('rejects a pseudonym or createdBy on the wrong account type', async () => {
    await expect(createStaff('dispatcher', { pseudonym: 'Citizen-X' })).rejects.toThrow(
      /only citizens/,
    );
    const admin = await createStaff('government_admin');
    await expect(createCitizen({ createdBy: admin._id })).rejects.toThrow(/register themselves/);
  });
});
