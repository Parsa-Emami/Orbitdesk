import { createOpenApiDocument, createSuccessEnvelope } from '@orbitdesk/contracts';
import { apiReference } from '@scalar/express-api-reference';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { AppError } from './lib/errors.js';
import { createLogger } from './lib/logger.js';
import { createCsrfOriginMiddleware } from './middleware/csrf-origin.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { requestContextMiddleware } from './middleware/request-context.js';

export interface HealthDependencies {
  checkPostgres: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export interface AppDependencies {
  health: HealthDependencies;
  logger?: Logger;
  allowedOrigins?: readonly string[];
  enableApiDocs?: boolean;
  trustProxyHops?: number | undefined;
  registerRoutes?: (app: Express) => void;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const logger = deps.logger ?? createLogger({ level: 'silent' });

  const jsonParser = express.json({ limit: '1mb' });

  app.disable('x-powered-by');
  if (deps.trustProxyHops !== undefined && deps.trustProxyHops > 0) {
    app.set('trust proxy', deps.trustProxyHops);
  }
  app.use(helmet());
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/storage/stub/')) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(requestContextMiddleware(logger));

  app.get('/api/health/live', (req, res) => {
    res.status(200).json(createSuccessEnvelope({ status: 'ok' }, req.requestId));
  });

  app.get('/api/health/ready', async (req, res, next) => {
    try {
      const [postgresOk, redisOk] = await Promise.all([
        deps.health.checkPostgres(),
        deps.health.checkRedis(),
      ]);

      if (!postgresOk || !redisOk) {
        const down: string[] = [];
        if (!postgresOk) down.push('postgres');
        if (!redisOk) down.push('redis');
        next(
          new AppError({
            code: 'DEPENDENCY_UNAVAILABLE',
            detail: `Required dependencies unavailable: ${down.join(', ')}.`,
          }),
        );
        return;
      }

      res.status(200).json(
        createSuccessEnvelope(
          {
            status: 'ok',
            postgres: 'up',
            redis: 'up',
          },
          req.requestId,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/openapi.json', (_req, res) => {
    res.status(200).json(createOpenApiDocument());
  });

  if (deps.enableApiDocs === true) {
    // Scalar renders an inline module script that imports its bundle from the CDN, injects styles
    // at runtime, and loads its web fonts from fonts.scalar.com, so this single route needs a
    // relaxed CSP. Mounting it here overwrites the header set by `helmet()` for `/api/docs` only;
    // every other route keeps the defaults.
    app.get(
      '/api/docs',
      helmet.contentSecurityPolicy({
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'", 'data:', 'https://fonts.scalar.com'],
          frameAncestors: ["'none'"],
        },
      }),
      apiReference({ url: '/api/openapi.json' }),
    );
  }

  if (deps.allowedOrigins !== undefined) {
    app.use('/api', createCsrfOriginMiddleware({ allowedOrigins: deps.allowedOrigins }));
  }

  if (deps.registerRoutes !== undefined) {
    deps.registerRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
