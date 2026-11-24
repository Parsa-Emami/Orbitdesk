import { createSuccessEnvelope, createWorkspaceRequestSchema } from '@orbitdesk/contracts';
import { Router, type RequestHandler } from 'express';
import { AppError } from '../../lib/errors.js';
import type { WorkspaceService } from './workspace.service.js';

export interface WorkspaceRouterDependencies {
  workspaceService: WorkspaceService;
  requireSession: RequestHandler;
  requireWorkspaceMember: RequestHandler;
  registerWorkspaceRoutes?: (scopedRouter: Router) => void;
}

export function createWorkspaceRouter(deps: WorkspaceRouterDependencies): Router {
  const router = Router();

  router.post('/', deps.requireSession, async (req, res, next) => {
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

      const input = createWorkspaceRequestSchema.parse(req.body);
      const workspace = await deps.workspaceService.createWorkspace(input, auth.user.id);

      req.log.info(
        {
          event: 'workspace.created',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          slug: workspace.slug,
        },
        'workspace created',
      );

      res.status(201).json(createSuccessEnvelope({ workspace }, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  const scopedRouter = Router({ mergeParams: true });
  if (deps.registerWorkspaceRoutes !== undefined) {
    deps.registerWorkspaceRoutes(scopedRouter);
  }

  router.use('/:workspaceId', deps.requireSession, deps.requireWorkspaceMember, scopedRouter);

  return router;
}
