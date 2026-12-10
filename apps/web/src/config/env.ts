import { z } from 'zod';

const apiBaseUrlSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (value === '') {
        return true;
      }
      try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    'VITE_API_BASE_URL must be an http(s) URL or empty string for same-origin proxy',
  )
  .transform((url) => url.replace(/\/+$/, ''));

const webEnvSchema = z.object({
  VITE_API_BASE_URL: apiBaseUrlSchema.default('http://localhost:4000'),
});

export type WebConfig = z.infer<typeof webEnvSchema>;

export function parseWebEnv(rawEnv: Record<string, string | boolean | undefined>): WebConfig {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    if (typeof value === 'string') {
      normalized[key] = value;
    }
  }

  const parsed = webEnvSchema.safeParse(normalized);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid web environment configuration: ${message}`);
  }
  return parsed.data;
}

export const webConfig = parseWebEnv(import.meta.env);
