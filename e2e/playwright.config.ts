import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(__dirname, '..');
const apiEnvPath = path.join(rootDir, 'apps', 'api', '.env');
if (
  !process.env.E2E_DATABASE_URL &&
  !process.env.DATABASE_URL &&
  existsSync(apiEnvPath) &&
  typeof process.loadEnvFile === 'function'
) {
  process.loadEnvFile(apiEnvPath);
}

const databaseUrl = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
const jwtSecret =
  process.env.JWT_SIGNING_SECRET && process.env.JWT_SIGNING_SECRET.trim().length >= 32
    ? process.env.JWT_SIGNING_SECRET
    : `e2e-synthetic-jwt-secret-${randomBytes(24).toString('hex')}`;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: {
    timeout: 20_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] },
    },
  ],
  webServer: databaseUrl
    ? [
        {
          command: 'npm --workspace=@clinicflow/api run dev',
          cwd: rootDir,
          url: 'http://localhost:4000/ready',
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            NODE_ENV: 'test',
            PORT: '4000',
            DATABASE_URL: databaseUrl,
            CORS_ORIGIN: 'http://localhost:5173',
            COOKIE_SECURE: 'false',
            JWT_SIGNING_SECRET: jwtSecret,
            AUTH_RATE_LIMIT_MAX: '500',
            RATE_LIMIT_MAX: '2000',
            LOG_LEVEL: 'warn',
          },
        },
        {
          command: 'npm --workspace=@clinicflow/web run dev',
          cwd: rootDir,
          url: 'http://localhost:5173',
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_API_BASE_URL: '',
          },
        },
      ]
    : undefined,
});
