import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import { sanitizeRequestPath } from '../lib/logger.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfOriginDependencies {
  allowedOrigins: readonly string[];
}

export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((item) => new URL(item).origin);
}

function extractOrigin(headerValue: string | undefined): string | null {
  if (headerValue === undefined || headerValue.length === 0) {
    return null;
  }

  try {
    const parsed = new URL(headerValue);
    return parsed.origin === 'null' ? null : parsed.origin;
  } catch {
    return null;
  }
}

export function createCsrfOriginMiddleware(deps: CsrfOriginDependencies): RequestHandler {
  const allowedSet = new Set(deps.allowedOrigins.map((origin) => new URL(origin).origin));

  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    const candidate = originHeader !== undefined ? originHeader : req.get('referer');
    const resolvedOrigin = extractOrigin(candidate);

    if (resolvedOrigin === null || !allowedSet.has(resolvedOrigin)) {
      req.log.warn(
        {
          event: 'security.csrf_origin_mismatch',
          method: req.method,
          path: sanitizeRequestPath(req.originalUrl),
        },
        'csrf origin check rejected request',
      );
      next(
        new AppError({
          code: 'CSRF_ORIGIN_MISMATCH',
          detail: 'Request origin is not allowed.',
        }),
      );
      return;
    }

    next();
  };
}
