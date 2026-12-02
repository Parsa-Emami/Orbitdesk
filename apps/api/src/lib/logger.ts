import { isSpanContextValid, trace } from '@opentelemetry/api';
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export interface CreateLoggerOptions {
  level?: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  service?: string;
  destination?: DestinationStream;
}

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'password_hash',
  'passwordHash',
  'token',
  'tokenHash',
  'token_hash',
  'sessionToken',
  'invitationToken',
  'encryptedToken',
  'inviteUrl',
  ...[
    'SMTP_USER',
    'SMTP_PASS',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'SESSION_COOKIE_SECRET',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ].flatMap((key) => [key, `env.${key}`, `config.${key}`, `err.${key}`]),
  ...['auth', 'config.auth', 'err.auth'].flatMap((prefix) => [`${prefix}.user`, `${prefix}.pass`]),
];

function getActiveTraceContext(): { traceId?: string; spanId?: string } {
  const activeSpan = trace.getActiveSpan();
  if (activeSpan === undefined) {
    return {};
  }

  const spanContext = activeSpan.spanContext();
  if (!isSpanContextValid(spanContext)) {
    return {};
  }

  return {
    traceId: spanContext.traceId,
    spanId: spanContext.spanId,
  };
}

export function sanitizeRequestPath(rawPath: string): string {
  return rawPath.replace(/\/api\/invitations\/[^/?#]+/g, '/api/invitations/[REDACTED]');
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const pinoOptions: LoggerOptions = {
    level: options.level ?? 'info',
    base: { service: options.service ?? 'orbitdesk-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    mixin() {
      return getActiveTraceContext();
    },
  };

  if (options.destination !== undefined) {
    return pino(pinoOptions, options.destination);
  }

  return pino(pinoOptions);
}
