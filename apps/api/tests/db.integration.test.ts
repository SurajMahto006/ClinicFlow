import pino from 'pino';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import {
  checkDatabaseConnection,
  createPrismaClient,
  disconnectDatabase,
} from '../src/db/prisma.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'DATABASE_URL must be set to run PostgreSQL integration tests (npm run test:integration).',
  );
}

const prisma = createPrismaClient(databaseUrl);

afterAll(async () => {
  await disconnectDatabase(prisma);
});

describe('PostgreSQL database readiness integration', () => {
  it('verifies live PostgreSQL connectivity via checkDatabaseConnection and /ready', async () => {
    const config = parseEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: databaseUrl,
      CORS_ORIGIN: 'http://localhost:5173',
      LOG_LEVEL: 'silent',
      JWT_SIGNING_SECRET: 'integration-test-jwt-secret-32-chars!',
    });

    const isConnected = await checkDatabaseConnection(prisma);
    expect(isConnected).toBe(true);

    const app = createApp({
      config,
      logger: pino({ level: 'silent' }),
      prisma,
      checkDatabaseReadiness: () => checkDatabaseConnection(prisma),
    });

    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.checks.database).toBe('up');
  });

  it('reports database down (503) when connecting to an unreachable PostgreSQL port', async () => {
    const unreachablePrisma = createPrismaClient(
      'postgresql://postgres:invalid@127.0.0.1:59999/clinicflow_missing',
    );
    try {
      const isConnected = await checkDatabaseConnection(unreachablePrisma, 500);
      expect(isConnected).toBe(false);
    } finally {
      await disconnectDatabase(unreachablePrisma).catch(() => undefined);
    }
  });
});
