import { AsyncLocalStorage } from 'node:async_hooks';
import {
  context,
  ROOT_CONTEXT,
  trace,
  TraceFlags,
  type Context,
  type ContextManager,
} from '@opentelemetry/api';
import { afterEach, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function registerTestContextManager(): void {
  const storage = new AsyncLocalStorage<Context>();
  const manager: ContextManager = {
    active: () => storage.getStore() ?? ROOT_CONTEXT,
    with: (ctx, fn, thisArg, ...args) => storage.run(ctx, () => fn.apply(thisArg, args)),
    bind: (_ctx, target) => target,
    enable: () => manager,
    disable: () => {
      storage.disable();
      return manager;
    },
  };
  context.setGlobalContextManager(manager);
}

afterEach(() => {
  context.disable();
});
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

it('omits traceId and spanId outside an active span and injects them inside one for root and child loggers', () => {
  registerTestContextManager();
  const chunks: string[] = [];
  const logger = createLogger({
    destination: {
      write(chunk) {
        chunks.push(chunk);
      },
    },
  });

  logger.info('outside span');

  const traceId = 'abcdef0123456789abcdef0123456789';
  const spanId = 'fedcba9876543210';
  const activeSpan = trace.wrapSpanContext({
    traceId,
    spanId,
    traceFlags: TraceFlags.SAMPLED,
  });

  context.with(trace.setSpan(context.active(), activeSpan), () => {
    logger.info('inside root span');
    const child = logger.child({ requestId: 'req-123' });
    child.info({ password: 'secret-value' }, 'inside child span');
  });

  const outsideEntry = JSON.parse(chunks[0] ?? '{}') as Record<string, unknown>;
  expect(outsideEntry.traceId).toBeUndefined();
  expect(outsideEntry.spanId).toBeUndefined();

  const rootEntry = JSON.parse(chunks[1] ?? '{}') as Record<string, unknown>;
  expect(rootEntry.traceId).toBe(traceId);
  expect(rootEntry.spanId).toBe(spanId);

  const childEntry = JSON.parse(chunks[2] ?? '{}') as Record<string, unknown>;
  expect(childEntry.traceId).toBe(traceId);
  expect(childEntry.spanId).toBe(spanId);
  expect(childEntry.requestId).toBe('req-123');
  expect(childEntry.password).toBe('[REDACTED]');
});
