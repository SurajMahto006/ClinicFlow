import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

describe('API environment validation', () => {
  const validEnv = {
    NODE_ENV: 'test',
    PORT: '4000',
    DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/clinicflow_test',
    CORS_ORIGIN: 'http://localhost:5173, https://clinicflow.example.com',
    LOG_LEVEL: 'info',
    RATE_LIMIT_WINDOW_MS: '900000',
    RATE_LIMIT_MAX: '100',
    AUTH_RATE_LIMIT_WINDOW_MS: '900000',
    AUTH_RATE_LIMIT_MAX: '15',
    TRUST_PROXY: 'false',
    JWT_SIGNING_SECRET: 'test-only-32-character-signing-secret!!',
  };

  it('parses valid configuration and defaults COOKIE_SECURE by NODE_ENV', () => {
    const testConfig = parseEnv(validEnv);
    expect(testConfig.PORT).toBe(4000);
    expect(testConfig.CORS_ORIGIN).toEqual([
      'http://localhost:5173',
      'https://clinicflow.example.com',
    ]);
    expect(testConfig.TRUST_PROXY).toBe(false);
    expect(testConfig.COOKIE_SECURE).toBe(false);

    const prodConfig = parseEnv({ ...validEnv, NODE_ENV: 'production' });
    expect(prodConfig.COOKIE_SECURE).toBe(true);
    expect(prodConfig.AI_PROVIDER).toBe('disabled');

    expect(() =>
      parseEnv({
        ...validEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE must not be false when NODE_ENV is production/);

    expect(() =>
      parseEnv({
        ...validEnv,
        NODE_ENV: 'production',
        AI_PROVIDER: 'mock',
      }),
    ).toThrow(/AI_PROVIDER must not be "mock" when NODE_ENV is production/);
  });

  it('rejects non-PostgreSQL database URLs such as SQLite', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        DATABASE_URL: 'file:./dev.db',
      }),
    ).toThrow(/PostgreSQL connection string/);
  });

  it('rejects missing or short JWT_SIGNING_SECRET', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        JWT_SIGNING_SECRET: 'too-short',
      }),
    ).toThrow(/JWT_SIGNING_SECRET/);
  });

  it('rejects missing DATABASE_URL', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        DATABASE_URL: '',
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects invalid CORS_ORIGIN entries', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        CORS_ORIGIN: 'not-a-url',
      }),
    ).toThrow(/CORS_ORIGIN/);
  });

  it('rejects out-of-range PORT', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        PORT: '70000',
      }),
    ).toThrow(/PORT/);
  });
});
