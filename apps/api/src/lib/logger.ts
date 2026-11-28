import pino, { type DestinationStream, type Logger } from 'pino';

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

export function sanitizeRequestPath(rawPath: string): string {
  return rawPath.replace(/\/api\/invitations\/[^/?#]+/g, '/api/invitations/[REDACTED]');
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const pinoOptions = {
    level: options.level ?? 'info',
    base: { service: options.service ?? 'orbitdesk-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
  };

  if (options.destination !== undefined) {
    return pino(pinoOptions, options.destination);
  }

  return pino(pinoOptions);
}
