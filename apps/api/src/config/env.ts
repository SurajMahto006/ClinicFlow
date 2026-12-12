import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const postgresUrlSchema = z
  .string()
  .trim()
  .min(1, 'DATABASE_URL is required')
  .refine(
    (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
    'DATABASE_URL must be a PostgreSQL connection string (postgresql:// or postgres://)',
  );

const corsOriginsSchema = z
  .string()
  .trim()
  .min(1, 'CORS_ORIGIN is required')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .refine((origins) => origins.length > 0, 'CORS_ORIGIN must contain at least one origin')
  .refine(
    (origins) =>
      origins.every((origin) => {
        try {
          const parsed = new URL(origin);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      }),
    'Every CORS_ORIGIN entry must be a valid http:// or https:// URL',
  );

const optionalCookieDomainSchema = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value && value.length > 0 ? value : undefined));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: postgresUrlSchema,
    CORS_ORIGIN: corsOriginsSchema,
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(15),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    JWT_SIGNING_SECRET: z
      .string()
      .min(32, 'JWT_SIGNING_SECRET must be at least 32 characters long'),
    JWT_ISSUER: z.string().trim().min(1).default('clinicflow-api'),
    JWT_AUDIENCE: z.string().trim().min(1).default('clinicflow-web'),
    JWT_ACCESS_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(3_600)
      .default(900),
    JWT_REFRESH_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(3_600)
      .max(2_592_000)
      .default(604_800),
    COOKIE_DOMAIN: optionalCookieDomainSchema,
    COOKIE_SECURE: z.enum(['true', 'false']).optional(),
    AI_PROVIDER: z.enum(['mock', 'disabled']).optional(),
    AI_REQUEST_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(10_000),
    AI_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  })
  .superRefine((parsed, ctx) => {
    if (parsed.NODE_ENV === 'production' && parsed.COOKIE_SECURE === 'false') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'COOKIE_SECURE must not be false when NODE_ENV is production',
        path: ['COOKIE_SECURE'],
      });
    }
    if (parsed.NODE_ENV === 'production' && parsed.AI_PROVIDER === 'mock') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'AI_PROVIDER must not be "mock" when NODE_ENV is production',
        path: ['AI_PROVIDER'],
      });
    }
  })
  .transform((parsed) => ({
    ...parsed,
    AI_PROVIDER:
      parsed.AI_PROVIDER ?? (parsed.NODE_ENV === 'production' ? 'disabled' : 'mock'),
    COOKIE_SECURE:
      parsed.COOKIE_SECURE !== undefined
        ? parsed.COOKIE_SECURE === 'true'
        : parsed.NODE_ENV === 'production',
  }));

export type AppConfig = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: Record<string, string | undefined>): AppConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

export function loadConfig(): AppConfig {
  const envPath = resolve(process.cwd(), '.env');
  if (process.env.NODE_ENV !== 'test' && existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
  return parseEnv(process.env);
}
