import type { RequestHandler } from 'express';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../db/types.js';
import { AppError } from '../lib/errors.js';
import { hashSessionToken } from '../modules/identity/auth.service.js';

export interface SessionAuthDependencies {
  db: Kysely<Database>;
  cookieName: string;
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string,
): string | undefined {
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return undefined;
  }

  const segments = cookieHeader.split(';');
  for (const segment of segments) {
    const separatorIdx = segment.indexOf('=');
    if (separatorIdx === -1) {
      continue;
    }

    const name = segment.slice(0, separatorIdx).trim();
    if (name !== cookieName) {
      continue;
    }

    let rawValue = segment.slice(separatorIdx + 1).trim();
    if (rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')) {
      rawValue = rawValue.slice(1, -1);
    }

    if (rawValue.length === 0) {
      return undefined;
    }

    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return undefined;
}

export function createSessionAuthMiddleware(deps: SessionAuthDependencies): RequestHandler {
  return async (req, _res, next) => {
    try {
      const rawToken = parseCookieValue(req.headers.cookie, deps.cookieName);
      if (rawToken === undefined) {
        next(
          new AppError({
            code: 'UNAUTHENTICATED',
            detail: 'Authentication is required.',
          }),
        );
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const row = await deps.db
        .selectFrom('sessions')
        .innerJoin('users', 'users.id', 'sessions.user_id')
        .select([
          'sessions.id as session_id',
          'sessions.revoked_at as revoked_at',
          sql<boolean>`sessions.expires_at <= now()`.as('is_expired'),
          'users.id as user_id',
          'users.email as email',
          'users.display_name as display_name',
        ])
        .where('sessions.token_hash', '=', tokenHash)
        .executeTakeFirst();

      if (row === undefined || row.revoked_at !== null) {
        next(
          new AppError({
            code: 'UNAUTHENTICATED',
            detail: 'Invalid or revoked session.',
          }),
        );
        return;
      }

      if (row.is_expired) {
        next(
          new AppError({
            code: 'SESSION_EXPIRED',
            detail: 'Session has expired. Please sign in again.',
          }),
        );
        return;
      }

      req.auth = {
        sessionId: row.session_id,
        user: {
          id: row.user_id,
          email: row.email,
          displayName: row.display_name,
        },
      };
      req.log = req.log.child({ actorUserId: row.user_id });

      next();
    } catch (err) {
      next(err);
    }
  };
}
