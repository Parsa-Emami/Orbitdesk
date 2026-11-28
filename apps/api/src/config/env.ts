import { z } from 'zod';

const envBooleanSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const optionalEnvStringSchema = z
  .string()
  .min(1)
  .optional()
  .or(z.literal('').transform(() => undefined));
const optionalEnvEmailSchema = z
  .string()
  .email()
  .optional()
  .or(z.literal('').transform(() => undefined));
const optionalEnvUrlSchema = z
  .string()
  .url()
  .optional()
  .or(z.literal('').transform(() => undefined));

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    ALLOWED_ORIGINS: z.string().min(1).default('http://localhost:3000'),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    SESSION_COOKIE_NAME: z.string().min(1).default('orbitdesk_session'),
    SESSION_COOKIE_SECRET: z.string().min(32).default('dev-only-change-me-32-bytes-minimum-secret'),
    SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
    STORAGE_DRIVER: z.enum(['stub', 's3']).default('stub'),
    LOCAL_STORAGE_DIR: z.string().min(1).default('./tmp/uploads'),
    EMAIL_TRANSPORT: z.enum(['stub', 'ses', 'smtp']).default('stub'),
    SES_FROM_EMAIL: optionalEnvEmailSchema,
    SMTP_HOST: optionalEnvStringSchema,
    SMTP_FROM: optionalEnvEmailSchema,
    SMTP_USER: optionalEnvStringSchema,
    SMTP_PASS: optionalEnvStringSchema,
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: envBooleanSchema.default('false'),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET_NAME: optionalEnvStringSchema,
    S3_ENDPOINT: optionalEnvUrlSchema,
    S3_ACCESS_KEY_ID: optionalEnvStringSchema,
    S3_SECRET_ACCESS_KEY: optionalEnvStringSchema,
    S3_FORCE_PATH_STYLE: envBooleanSchema.default('false'),
    ENABLE_API_DOCS: envBooleanSchema.optional(),
    OTEL_SERVICE_NAME: z.string().min(1).default('orbitdesk-api'),
    OTEL_EXPORTER_OTLP_ENDPOINT: optionalEnvUrlSchema,
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((parsed, ctx) => {
    if (parsed.STORAGE_DRIVER === 's3' && !parsed.S3_BUCKET_NAME) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BUCKET_NAME'],
        message: 'S3_BUCKET_NAME is required for s3 storage',
      });
    }
    if (parsed.EMAIL_TRANSPORT === 'ses' && !parsed.SES_FROM_EMAIL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SES_FROM_EMAIL'],
        message: 'SES_FROM_EMAIL is required for ses email',
      });
    }
    if (parsed.EMAIL_TRANSPORT === 'smtp') {
      for (const field of ['SMTP_HOST', 'SMTP_FROM'] as const) {
        if (!parsed[field]) {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: `${field} is required for smtp email`,
          });
        }
      }
    }
  })
  .transform((parsed) => ({
    ...parsed,
    ENABLE_API_DOCS: parsed.ENABLE_API_DOCS ?? parsed.NODE_ENV !== 'production',
  }));

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function parseEnv(raw: Record<string, string | undefined>): ApiEnv {
  return apiEnvSchema.parse(raw);
}

export function loadEnv(): ApiEnv {
  return parseEnv(process.env);
}
