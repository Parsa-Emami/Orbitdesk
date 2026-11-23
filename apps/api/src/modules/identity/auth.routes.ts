import {
  createSuccessEnvelope,
  loginRequestSchema,
  registerRequestSchema,
} from '@orbitdesk/contracts';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { AppError } from '../../lib/errors.js';
import type { AuthService, SessionRequestMetadata } from './auth.service.js';

export interface AuthRouterDependencies {
  authService: AuthService;
  requireSession: RequestHandler;
  cookieName: string;
  sessionTtlHours: number;
  isProduction: boolean;
  loginRateLimiter?: RequestHandler;
  registerRateLimiter?: RequestHandler;
}

const noopMiddleware: RequestHandler = (_req, _res, next) => {
  next();
};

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

function clearSessionCookie(res: Response, deps: AuthRouterDependencies): void {
  res.clearCookie(deps.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: deps.isProduction,
  });
}

export function createAuthRouter(deps: AuthRouterDependencies): Router {
  const router = Router();
  const registerRateLimiter = deps.registerRateLimiter ?? noopMiddleware;
  const loginRateLimiter = deps.loginRateLimiter ?? noopMiddleware;

  router.post('/register', registerRateLimiter, async (req, res, next) => {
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

  router.post('/login', loginRateLimiter, async (req, res, next) => {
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

  router.post('/logout', deps.requireSession, async (req, res, next) => {
    try {
      const auth = req.auth;
      if (auth === undefined) {
        next(
          new AppError({
            code: 'UNAUTHENTICATED',
            detail: 'Authentication is required.',
          }),
        );
        return;
      }

      await deps.authService.logout(auth.sessionId);
      clearSessionCookie(res, deps);
      req.log.info(
        {
          event: 'auth.logout.succeeded',
          actorUserId: auth.user.id,
          sessionId: auth.sessionId,
        },
        'user logged out',
      );
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', deps.requireSession, async (req, res, next) => {
    try {
      const auth = req.auth;
      if (auth === undefined) {
        next(
          new AppError({
            code: 'UNAUTHENTICATED',
            detail: 'Authentication is required.',
          }),
        );
        return;
      }

      const payload = await deps.authService.getMe(auth.user);
      res.status(200).json(createSuccessEnvelope(payload, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
