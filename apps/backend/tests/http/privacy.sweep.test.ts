import { describe, expect, it } from 'vitest';
import { UserModel } from '../../src/modules/users/user.model.js';
import { USER_ROLES } from '../../src/modules/users/user.constants.js';
import { createHarness, type TestUser } from '../helpers/harness.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const location = { longitude: 85.324, latitude: 27.7172, accuracyMeters: 12 };

/**
 * "Never expose private citizen information": seed one citizen with distinctive personal data
 * and prove that none of it appears in any listing or detail endpoint reachable by anyone
 * except the citizen themselves — not even by staff holding every other permission.
 */
describe('citizen privacy sweep', () => {
  it('keeps a citizen’s phone, e-mail, name and user id out of every endpoint staff and strangers can read', async () => {
    const stranger = await h.signUp('citizen', { displayName: 'Another Person' });
    const victim = await h.signUp('citizen', { displayName: 'Kamala Shrestha-Unique' });
    await UserModel.updateOne({ _id: victim._id }, { $set: { email: 'kamala.unique@example.np' } });
    const secrets = [
      victim.identifier,
      '9800000099',
      'kamala.unique@example.np',
      'Kamala Shrestha-Unique',
      victim.id,
    ];

    await h.defaultStation();
    const staff: Record<string, TestUser> = {
      government_admin: await h.signUp('government_admin'),
      government_verifier: await h.signUp('government_verifier'),
      police_admin: await h.signUp('police_admin'),
      dispatcher: await h.signUp('dispatcher'),
      police_officer: await h.signUp('police_officer', { dutyStatus: 'on_duty' }),
    };

    // Data the victim produces: a disaster report, a police case (assigned), notifications, a device.
    const disasterId = (
      await h.as(victim).post('/reports/disaster', {
        category: 'flood',
        description: 'Water is entering our house.',
        location,
      })
    ).body.data.id as string;
    const caseId = (
      await h.as(victim).post('/reports/police', {
        category: 'theft',
        description: 'My phone was stolen.',
        location,
      })
    ).body.data.id as string;
    await h.as(staff.government_verifier).post(`/gov/reports/${disasterId}/start-review`);
    await h
      .as(staff.dispatcher)
      .post(`/police/cases/${caseId}/assign`, { officerId: (staff.police_officer as TestUser).id });
    await h.as(victim).put('/me/devices', {
      installationId: 'victim-install-1',
      platform: 'ios',
      fcmToken: `fcm-${'v'.repeat(40)}`,
    });

    const routes = h.registry.routes.filter((r) => r.method === 'get' && !r.path.includes(':'));
    const detailPaths = [
      `/gov/reports/${disasterId}`,
      `/police/cases/${caseId}`,
      `/reports/disaster/${disasterId}`,
      `/reports/police/${caseId}`,
    ];
    const callers: Array<[string, TestUser]> = [
      ['stranger-citizen', stranger],
      ...Object.entries(staff),
    ];

    let inspected = 0;
    for (const [label, user] of callers) {
      for (const path of [...routes.map((r) => r.path), ...detailPaths]) {
        const res = await h.as(user).get(`${path}?limit=100`);
        if (res.status !== 200) continue; // not permitted / not found is fine
        inspected += 1;
        const body = JSON.stringify(res.body);
        for (const secret of secrets) {
          expect(body, `${label} GET ${path} leaked "${secret}"`).not.toContain(secret);
        }
      }
    }
    expect(inspected).toBeGreaterThan(20); // the sweep actually looked at real responses

    // Public endpoints, without any credentials.
    for (const path of ['/zones/active', '/health', '/health/ready']) {
      const body = JSON.stringify((await h.as(undefined).get(path)).body);
      for (const secret of secrets) expect(body, `public GET ${path}`).not.toContain(secret);
    }

    // Detector check: the deliberate, audited reveal endpoint DOES contain the secrets, and the
    // very same scan flags it — so a silent pass above cannot mean the scan is blind.
    const reveal = await h
      .as(staff.government_admin)
      .post(`/gov/reports/${disasterId}/reveal-reporter`, {
        reason: 'Verifying that the leak detector works.',
      });
    const revealed = JSON.stringify(reveal.body);
    expect(secrets.filter((secret) => revealed.includes(secret)).length).toBeGreaterThanOrEqual(2);

    // The victim can still see their OWN data (the sweep is not passing because nothing works).
    expect(JSON.stringify((await h.as(victim).get('/me')).body)).toContain(victim.identifier);
  });

  it('covers every role that exists, so a new role cannot be forgotten', () => {
    expect(USER_ROLES).toEqual([
      'citizen',
      'government_admin',
      'government_verifier',
      'police_admin',
      'dispatcher',
      'police_officer',
    ]);
  });
});
