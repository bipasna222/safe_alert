import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApplication } from '../../src/app.js';
import { REDACTED_PATHS } from '../../src/utils/logger.js';
import { testConfig } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();

describe('request logging', () => {
  it('never writes passwords, tokens, phone numbers, e-mail addresses or locations to the log', async () => {
    const lines: string[] = [];
    // Same redaction rules as production, but at `info` so request logs are actually emitted.
    const logger = pino(
      { level: 'info', redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } },
      { write: (line: string) => void lines.push(line) },
    );
    const { app } = createApplication({
      config: testConfig(),
      logger,
      checkDatabase: async () => true,
    });
    const api = request(app);

    const password = 'Zebra-Unique-Passphrase-77';
    const phone = '9841777666';
    const registered = await api.post('/api/v1/auth/register').send({
      phone,
      password,
      displayName: 'Unique Logging Person',
      email: 'unique.logging@example.np',
    });
    expect(registered.status).toBe(201);
    const { accessToken, refreshToken } = registered.body.data.tokens as {
      accessToken: string;
      refreshToken: string;
    };
    await api.post('/api/v1/auth/login').send({ identifier: phone, password });
    await api
      .post('/api/v1/auth/login')
      .send({ identifier: phone, password: 'wrong-Zebra-attempt-1' });
    await api.get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`);
    await api.post('/api/v1/auth/refresh').send({ refreshToken });
    await api
      .put('/api/v1/me/devices')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        installationId: 'log-install-001',
        platform: 'ios',
        fcmToken: `fcm-unique-device-token-${'q'.repeat(30)}`,
      });

    const everything = lines.join('\n');
    expect(lines.length).toBeGreaterThan(5); // request logs really were produced
    for (const secret of [
      password,
      'wrong-Zebra-attempt-1',
      phone,
      '+977' + phone,
      'unique.logging@example.np',
      'Unique Logging Person',
      accessToken,
      refreshToken,
      'fcm-unique-device-token',
      'Bearer ',
    ]) {
      expect(everything, `log contains "${secret}"`).not.toContain(secret);
    }
    expect(everything).toContain('/api/v1/auth/login'); // …but the request itself is logged
  });
});
