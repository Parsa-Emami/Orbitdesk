import { z } from 'zod';

export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ALLOWED_ORIGINS: z.string().min(1).default('http://localhost:3000'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  SESSION_COOKIE_NAME: z.string().min(1).default('orbitdesk_session'),
  SESSION_COOKIE_SECRET: z.string().min(32).default('dev-only-change-me-32-bytes-minimum-secret'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  OTEL_SERVICE_NAME: z.string().min(1).default('orbitdesk-api'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function parseEnv(raw: Record<string, string | undefined>): ApiEnv {
  return apiEnvSchema.parse(raw);
}

export function loadEnv(): ApiEnv {
  return parseEnv(process.env);
}
