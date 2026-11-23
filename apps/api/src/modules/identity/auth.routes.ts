import {
  createSuccessEnvelope,
  loginRequestSchema,
  registerRequestSchema,
} from '@orbitdesk/contracts';
import { Router, type Request, type Response } from 'express';
import { AppError } from '../../lib/errors.js';
import type { AuthService, SessionRequestMetadata } from './auth.service.js';

export interface AuthRouterDependencies {
  authService: AuthService;
  cookieName: string;
  sessionTtlHours: number;
  isProduction: boolean;
}

function extractSessionMetadata(req: Request): SessionRequestMetadata {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
  };
}

function setSessionCookie(res: Response, deps: AuthRouterDependencies, rawToken: string): void {
  res.cookie(deps.cookieName, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: deps.isProduction,
    maxAge: deps.sessionTtlHours * 60 * 60 * 1000,
  });
}

export function createAuthRouter(deps: AuthRouterDependencies): Router {
  const router = Router();

  router.post('/register', async (req, res, next) => {
    try {
      const input = registerRequestSchema.parse(req.body);
      const result = await deps.authService.register(input, extractSessionMetadata(req));
      setSessionCookie(res, deps, result.sessionToken);
      req.log.info(
        {
          event: 'auth.register.succeeded',
          actorUserId: result.user.id,
          sessionId: result.sessionId,
        },
        'user registered',
      );
      res.status(201).json(createSuccessEnvelope({ user: result.user }, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const input = loginRequestSchema.parse(req.body);
      const result = await deps.authService.login(input, extractSessionMetadata(req));
      setSessionCookie(res, deps, result.sessionToken);
      req.log.info(
        {
          event: 'auth.login.succeeded',
          actorUserId: result.user.id,
          sessionId: result.sessionId,
        },
        'user logged in',
      );
      res
        .status(200)
        .json(
          createSuccessEnvelope(
            { user: result.user, workspaces: result.workspaces },
            req.requestId,
          ),
        );
    } catch (err) {
      if (err instanceof AppError && err.code === 'INVALID_CREDENTIALS') {
        req.log.warn({ event: 'auth.login.failed' }, 'invalid login credentials');
      }
      next(err);
    }
  });

  return router;
}
