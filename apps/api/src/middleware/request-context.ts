import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { sanitizeRequestPath } from '../lib/logger.js';

const VALID_REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function resolveRequestId(headerValue: string | string[] | undefined): string {
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (candidate !== undefined && VALID_REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }
  return `req_${randomUUID()}`;
}

export function requestContextMiddleware(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    const requestId = resolveRequestId(req.headers['x-request-id']);

    req.requestId = requestId;
    req.log = logger.child({ requestId });
    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      req.log.info(
        {
          method: req.method,
          path: sanitizeRequestPath(req.originalUrl),
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        },
        'http request completed',
      );
    });

    next();
  };
}
