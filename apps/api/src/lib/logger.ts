import pino, { type Logger } from 'pino';

export interface CreateLoggerOptions {
  level?: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  service?: string;
}

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'password',
  'password_hash',
  'passwordHash',
  'token',
  'tokenHash',
  'token_hash',
];

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  return pino({
    level: options.level ?? 'info',
    base: { service: options.service ?? 'orbitdesk-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
  });
}
