import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const base = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/safealert',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
};

describe('loadConfig', () => {
  it('applies safe defaults', () => {
    const config = loadConfig({ ...base });
    expect(config.env).toBe('development');
    expect(config.port).toBe(4000);
    expect(config.mongo.autoIndex).toBe(true);
    expect(config.http.trustProxy).toBe(false);
    expect(config.http.corsOrigins).toEqual([]);
  });

  it('fails fast without MONGODB_URI (no default database)', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('rejects a non-mongodb URI', () => {
    expect(() => loadConfig({ MONGODB_URI: 'http://example.com' })).toThrow(/MONGODB_URI/);
  });

  it('requires CORS_ORIGINS in production and disables autoIndex by default', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/CORS_ORIGINS/);
    const config = loadConfig({
      ...base,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://gov.example, https://police.example',
      PUSH_PROVIDER: 'fcm',
    });
    expect(config.http.corsOrigins).toEqual(['https://gov.example', 'https://police.example']);
    expect(config.mongo.autoIndex).toBe(false);
  });

  it('makes production choose a push provider explicitly, and validates the Firebase key', () => {
    const prod = { ...base, NODE_ENV: 'production', CORS_ORIGINS: 'https://gov.example' };
    expect(() => loadConfig(prod)).toThrow(/PUSH_PROVIDER/);
    expect(loadConfig({ ...prod, PUSH_PROVIDER: 'disabled' }).push.provider).toBe('disabled');
    expect(loadConfig({ ...base }).push).toEqual({
      provider: 'disabled',
      iosCriticalAlertsEntitled: false,
      maxAttempts: 5,
    });

    const key = { project_id: 'safealert-test', client_email: 'fcm@x.iam', private_key: 'PEM' };
    for (const encoded of [
      JSON.stringify(key),
      Buffer.from(JSON.stringify(key)).toString('base64'),
    ]) {
      expect(
        loadConfig({ ...base, PUSH_PROVIDER: 'fcm', FIREBASE_SERVICE_ACCOUNT_JSON: encoded }).push
          .serviceAccount,
      ).toEqual({ projectId: 'safealert-test', clientEmail: 'fcm@x.iam', privateKey: 'PEM' });
    }
    expect(() =>
      loadConfig({ ...base, FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"only"}' }),
    ).toThrow(/FIREBASE_SERVICE_ACCOUNT_JSON/);
    expect(() => loadConfig({ ...base, FIREBASE_SERVICE_ACCOUNT_JSON: 'not json' })).toThrow(
      /FIREBASE_SERVICE_ACCOUNT_JSON/,
    );
    // The critical-alert flag must be switched on deliberately (it needs Apple's entitlement).
    expect(
      loadConfig({ ...base, IOS_CRITICAL_ALERTS_ENTITLED: 'true' }).push.iosCriticalAlertsEntitled,
    ).toBe(true);
  });

  it('parses TRUST_PROXY hops and rejects garbage', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: '1' }).http.trustProxy).toBe(1);
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY/);
  });

  it('reports every problem at once', () => {
    try {
      loadConfig({ PORT: 'abc', NODE_ENV: 'staging' });
      expect.unreachable();
    } catch (error) {
      expect((error as ConfigError).issues.length).toBeGreaterThanOrEqual(3);
    }
  });
});
