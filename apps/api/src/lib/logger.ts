import pino, { type Logger } from 'pino';
import type { AppConfig } from '../config/env.js';

export const REDACTED_FIELDS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.rawNotes',
  '*.generatedSummary',
  '*.editedSummary',
  '*.databaseUrl',
  '*.DATABASE_URL',
];

export function createLogger(config: Pick<AppConfig, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
    redact: {
      paths: REDACTED_FIELDS,
      censor: '[REDACTED]',
    },
    base: {
      service: 'clinicflow-api',
      env: config.NODE_ENV,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
