import {
  createSuccessEnvelope,
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
} from '@orbitdesk/contracts';
import { Router, type Request } from 'express';
import { AppError } from '../../lib/errors.js';
import type { AuthenticatedContext, WorkspaceContext } from '../../types/express.d.js';
import { listNotificationsPage, type NotificationsRepo } from './notifications.repo.js';

export interface NotificationsRouterDependencies {
  notificationsRepo: NotificationsRepo;
}

interface ScopedRequestContext {
  auth: AuthenticatedContext;
  workspace: WorkspaceContext;
}

function requireScopedContext(req: Request): ScopedRequestContext {
  const auth = req.auth;
  if (auth === undefined) {
    throw new AppError({
      code: 'UNAUTHENTICATED',
      detail: 'Authentication is required.',
    });
  }

  const workspace = req.workspace;
  if (workspace === undefined) {
    throw new AppError({
      code: 'WORKSPACE_ACCESS_DENIED',
      detail: 'You do not have access to this workspace.',
    });
  }

  return { auth, workspace };
}

export function createNotificationsRouter(deps: NotificationsRouterDependencies): Router {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const query = listNotificationsQuerySchema.parse(req.query);
      const result = await listNotificationsPage(
        deps.notificationsRepo,
        workspace.id,
        auth.user.id,
        query,
      );
      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/read-all', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const result = await deps.notificationsRepo.markAllRead(workspace.id, auth.user.id);

      req.log.info(
        {
          event: 'notification.read_all',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          markedCount: result.markedCount,
          unreadCount: result.unreadCount,
        },
        'notifications marked read',
      );

      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:notificationId/read', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const { notificationId } = notificationIdParamsSchema.parse({
        workspaceId: workspace.id,
        notificationId: req.params['notificationId'],
      });

      const result = await deps.notificationsRepo.markRead(
        workspace.id,
        auth.user.id,
        notificationId,
      );

      if (result === null) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Notification not found.',
        });
      }

      req.log.info(
        {
          event: 'notification.read',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          notificationId,
          unreadCount: result.unreadCount,
        },
        'notification marked read',
      );

      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
