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
    });
    expect(config.http.corsOrigins).toEqual(['https://gov.example', 'https://police.example']);
    expect(config.mongo.autoIndex).toBe(false);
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
