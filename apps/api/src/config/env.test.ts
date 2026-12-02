import { readFileSync } from 'node:fs';
import { parseEnv as parseDotEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { parseEnv, resolveAppBaseUrl } from './env.js';

const baseEnv = {
  DATABASE_URL: 'postgresql://localhost/orbitdesk',
  REDIS_URL: 'redis://localhost:6379',
};

describe('production adapter environment configuration', () => {
  it('defaults to stub adapters without deployment settings', () => {
    expect(parseEnv(baseEnv)).toMatchObject({
      STORAGE_DRIVER: 'stub',
      EMAIL_TRANSPORT: 'stub',
      S3_REGION: 'us-east-1',
      S3_FORCE_PATH_STYLE: false,
      SMTP_PORT: 587,
      SMTP_SECURE: false,
    });
  });

  it.each([
    [{ STORAGE_DRIVER: 's3' }, 'S3_BUCKET_NAME'],
    [{ STORAGE_DRIVER: 's3', S3_BUCKET_NAME: '' }, 'S3_BUCKET_NAME'],
    [{ EMAIL_TRANSPORT: 'ses' }, 'SES_FROM_EMAIL'],
    [{ EMAIL_TRANSPORT: 'ses', SES_FROM_EMAIL: '' }, 'SES_FROM_EMAIL'],
    [{ EMAIL_TRANSPORT: 'smtp', SMTP_FROM: 'sender@example.com' }, 'SMTP_HOST'],
    [{ EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'localhost' }, 'SMTP_FROM'],
    [{ EMAIL_TRANSPORT: 'smtp', SMTP_HOST: '', SMTP_FROM: '' }, 'SMTP_HOST'],
  ])('rejects missing adapter settings %j at %s', (settings, field) => {
    expect(() => parseEnv({ ...baseEnv, ...settings })).toThrow(field);
  });

  it.each([
    { STORAGE_DRIVER: 's3', S3_BUCKET_NAME: 'attachments' },
    { EMAIL_TRANSPORT: 'ses', SES_FROM_EMAIL: 'sender@example.com' },
    { EMAIL_TRANSPORT: 'smtp', SMTP_HOST: 'localhost', SMTP_FROM: 'sender@example.com' },
  ])('accepts complete adapter settings %j', (settings) => {
    expect(parseEnv({ ...baseEnv, ...settings })).toMatchObject(settings);
  });

  it('keeps static S3 credentials optional for the IAM credential chain', () => {
    const parsed = parseEnv({ ...baseEnv, STORAGE_DRIVER: 's3', S3_BUCKET_NAME: 'attachments' });
    expect(parsed.S3_ACCESS_KEY_ID).toBeUndefined();
    expect(parsed.S3_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it.each(['SMTP_SECURE', 'S3_FORCE_PATH_STYLE', 'ENABLE_API_DOCS'])(
    'parses %s as a strict boolean',
    (field) => {
      for (const [raw, expected] of [
        ['true', true],
        ['1', true],
        ['false', false],
        ['0', false],
      ] as const) {
        expect(parseEnv({ ...baseEnv, [field]: raw })[field as 'SMTP_SECURE']).toBe(expected);
      }
      for (const raw of ['', 'yes', 'FALSE']) {
        expect(() => parseEnv({ ...baseEnv, [field]: raw })).toThrow(ZodError);
      }
    },
  );

  it.each(['0', '65536', '1.5', '', 'invalid'])('rejects invalid SMTP port %j', (SMTP_PORT) => {
    expect(() => parseEnv({ ...baseEnv, SMTP_PORT })).toThrow(ZodError);
  });

  it.each(['1', '65535'])('accepts SMTP port boundary %s', (SMTP_PORT) => {
    expect(parseEnv({ ...baseEnv, SMTP_PORT }).SMTP_PORT).toBe(Number(SMTP_PORT));
  });

  it.each(['S3_ENDPOINT', 'OTEL_EXPORTER_OTLP_ENDPOINT'])(
    'normalizes blank and validates configured %s',
    (field) => {
      expect(parseEnv(baseEnv)[field as 'S3_ENDPOINT']).toBeUndefined();
      expect(parseEnv({ ...baseEnv, [field]: '' })[field as 'S3_ENDPOINT']).toBeUndefined();
      expect(
        parseEnv({ ...baseEnv, [field]: 'http://localhost:4318' })[field as 'S3_ENDPOINT'],
      ).toBe('http://localhost:4318');
      expect(() => parseEnv({ ...baseEnv, [field]: 'invalid-url' })).toThrow(ZodError);
    },
  );

  it.each(['SES_FROM_EMAIL', 'SMTP_FROM'])(
    'rejects invalid %s even for stub transport',
    (field) => {
      expect(() => parseEnv({ ...baseEnv, [field]: 'invalid-email' })).toThrow(ZodError);
      expect(parseEnv({ ...baseEnv, [field]: '' })[field as 'SMTP_FROM']).toBeUndefined();
    },
  );

  it('preserves configured authentication and optional blank settings', () => {
    const settings = {
      SMTP_USER: 'user',
      SMTP_PASS: 'password',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
    };
    expect(parseEnv({ ...baseEnv, ...settings })).toMatchObject(settings);
    expect(parseEnv({ ...baseEnv, SMTP_USER: '', SMTP_PASS: '' })).toMatchObject({
      SMTP_USER: undefined,
      SMTP_PASS: undefined,
    });
  });

  it('accepts the committed safe example without logging its contents', () => {
    const example = parseDotEnv(
      readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8'),
    );
    expect(() => parseEnv(example)).not.toThrow();
  });

  it('rejects the development default SESSION_COOKIE_SECRET in production', () => {
    expect(() => parseEnv({ ...baseEnv, NODE_ENV: 'production' })).toThrow('SESSION_COOKIE_SECRET');
    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        SESSION_COOKIE_SECRET: 'dev-only-change-me-32-bytes-minimum-secret',
      }),
    ).toThrow('SESSION_COOKIE_SECRET');

    const prod = parseEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      SESSION_COOKIE_SECRET: 'prod-unique-random-secret-at-least-32-bytes-long',
    });
    expect(prod.NODE_ENV).toBe('production');
    expect(prod.SESSION_COOKIE_SECRET).toBe('prod-unique-random-secret-at-least-32-bytes-long');
  });

  it('resolves canonical app base URL from APP_URL or first ALLOWED_ORIGINS entry', () => {
    const withAppUrl = parseEnv({
      ...baseEnv,
      APP_URL: 'https://app.example.com/',
      ALLOWED_ORIGINS: 'https://other.example.com',
    });
    expect(resolveAppBaseUrl(withAppUrl)).toBe('https://app.example.com');

    const withAllowedOrigins = parseEnv({
      ...baseEnv,
      ALLOWED_ORIGINS: 'https://staging.example.com/, https://backup.example.com',
    });
    expect(resolveAppBaseUrl(withAllowedOrigins)).toBe('https://staging.example.com');
  });

  it('defaults TRUST_PROXY_HOPS to 0 and rejects negative or non-integer values', () => {
    expect(parseEnv(baseEnv).TRUST_PROXY_HOPS).toBe(0);
    expect(parseEnv({ ...baseEnv, TRUST_PROXY_HOPS: '0' }).TRUST_PROXY_HOPS).toBe(0);
    expect(parseEnv({ ...baseEnv, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(parseEnv({ ...baseEnv, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);

    for (const bad of ['-1', '1.5', '', 'invalid']) {
      expect(() => parseEnv({ ...baseEnv, TRUST_PROXY_HOPS: bad })).toThrow(ZodError);
    }
  });
});
