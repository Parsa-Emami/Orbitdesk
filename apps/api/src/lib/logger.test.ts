import { expect, it } from 'vitest';
import { createLogger } from './logger.js';
it('redacts provider and session credentials in supported structured metadata', () => {
  const keys = [
    'SMTP_USER',
    'SMTP_PASS',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'SESSION_COOKIE_SECRET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ];
  const secrets = Object.fromEntries(keys.map((key) => [key, `synthetic-${key}`]));
  let output = '';
  const logger = createLogger({
    destination: {
      write(chunk) {
        output += chunk;
      },
    },
  });
  logger.error(
    {
      ...secrets,
      env: secrets,
      config: { ...secrets, auth: { user: 'synthetic-auth-user', pass: 'synthetic-auth-pass' } },
      err: { ...secrets, auth: { user: 'synthetic-error-user', pass: 'synthetic-error-pass' } },
      auth: { user: 'synthetic-user', pass: 'synthetic-pass' },
      safe: 'visible',
    },
    'provider failed',
  );
  expect(output).not.toContain('synthetic-');
  expect(JSON.parse(output).safe).toBe('visible');
  expect(JSON.parse(output).SMTP_PASS).toBe('[REDACTED]');
});

it('redacts credentials attached to an actual Error after Pino serialization', () => {
  let output = '';
  const logger = createLogger({
    destination: {
      write(chunk) {
        output += chunk;
      },
    },
  });
  const err = Object.assign(new Error('provider unavailable'), {
    SMTP_PASS: 'synthetic-smtp-password',
    S3_SECRET_ACCESS_KEY: 'synthetic-s3-key',
    SESSION_COOKIE_SECRET: 'synthetic-session-secret',
    auth: { pass: 'synthetic-auth-password' },
  });
  logger.error({ err }, 'delivery failed');
  expect(output).not.toContain('synthetic-');
  expect(JSON.parse(output).err.message).toBe('provider unavailable');
});
