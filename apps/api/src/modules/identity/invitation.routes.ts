import {
  acceptInvitationParamsSchema,
  createInvitationRequestSchema,
  createSuccessEnvelope,
  workspaceInvitationParamsSchema,
} from '@orbitdesk/contracts';
import { Router, type Request, type RequestHandler } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireWorkspaceRole } from '../../middleware/workspace-guard.js';
import type {
  AuthenticatedContext,
  MembershipContext,
  WorkspaceContext,
} from '../../types/express.d.js';
import type { InvitationService } from './invitation.service.js';

export interface WorkspaceInvitationRouterDependencies {
  invitationService: InvitationService;
  includeRawToken: boolean;
}

export interface InvitationAcceptRouterDependencies {
  invitationService: InvitationService;
  requireSession: RequestHandler;
  acceptRateLimiter?: RequestHandler;
}

interface ScopedRequestContext {
  auth: AuthenticatedContext;
  workspace: WorkspaceContext;
  membership: MembershipContext;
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
  const membership = req.membership;
  if (workspace === undefined || membership === undefined) {
    throw new AppError({
      code: 'WORKSPACE_ACCESS_DENIED',
      detail: 'You do not have access to this workspace.',
    });
  }

  return { auth, workspace, membership };
}

function requireAuthContext(req: Request): AuthenticatedContext {
  if (req.auth === undefined) {
    throw new AppError({
      code: 'UNAUTHENTICATED',
      detail: 'Authentication is required.',
    });
  }
  return req.auth;
}

export function createWorkspaceInvitationRouter(
  deps: WorkspaceInvitationRouterDependencies,
): Router {
  const router = Router({ mergeParams: true });

  router.get('/', requireWorkspaceRole(['owner', 'admin']), async (req, res, next) => {
    try {
      const { workspace } = requireScopedContext(req);
      const invitations = await deps.invitationService.listInvitations(workspace.id);
      res.status(200).json(createSuccessEnvelope({ invitations }, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireWorkspaceRole(['owner', 'admin']), async (req, res, next) => {
    let logContext: { workspaceId: string; actorUserId: string; role: string } | undefined;
    try {
      const { auth, workspace, membership } = requireScopedContext(req);
      const input = createInvitationRequestSchema.parse(req.body);
      logContext = {
        workspaceId: workspace.id,
        actorUserId: auth.user.id,
        role: membership.role,
      };

      const result = await deps.invitationService.createInvitation(
        workspace.id,
        { userId: auth.user.id, role: membership.role },
        input,
      );

      req.log.info(
        {
          event: 'invitation.created',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          invitationId: result.invitation.id,
          role: result.invitation.role,
        },
        'workspace invitation created',
      );

      const responseData = {
        invitation: result.invitation,
        ...(deps.includeRawToken
          ? { token: result.rawToken, inviteUrl: `/invitations/${result.rawToken}` }
          : {}),
      };

      res.status(201).json(createSuccessEnvelope(responseData, req.requestId));
    } catch (err) {
      if (err instanceof AppError && err.code === 'INSUFFICIENT_ROLE' && logContext !== undefined) {
        req.log.warn(
          {
            event: 'security.insufficient_role',
            ...logContext,
          },
          'insufficient workspace role',
        );
      }
      next(err);
    }
  });

  router.delete(
    '/:invitationId',
    requireWorkspaceRole(['owner', 'admin']),
    async (req, res, next) => {
      let logContext:
        | { workspaceId: string; actorUserId: string; invitationId: string; role: string }
        | undefined;
      try {
        const { auth, workspace, membership } = requireScopedContext(req);
        const { invitationId } = workspaceInvitationParamsSchema.parse({
          workspaceId: workspace.id,
          invitationId: req.params['invitationId'],
        });
        logContext = {
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          invitationId,
          role: membership.role,
        };

        await deps.invitationService.revokeInvitation(
          workspace.id,
          { userId: auth.user.id, role: membership.role },
          invitationId,
        );

        req.log.info(
          {
            event: 'invitation.revoked',
            workspaceId: workspace.id,
            actorUserId: auth.user.id,
            invitationId,
          },
          'workspace invitation revoked',
        );

        res.status(204).end();
      } catch (err) {
        if (
          err instanceof AppError &&
          err.code === 'INSUFFICIENT_ROLE' &&
          logContext !== undefined
        ) {
          req.log.warn(
            {
              event: 'security.insufficient_role',
              ...logContext,
            },
            'insufficient workspace role',
          );
        }
        next(err);
      }
    },
  );

  return router;
}

export function createInvitationAcceptRouter(deps: InvitationAcceptRouterDependencies): Router {
  const router = Router();
  const middlewares: RequestHandler[] = [
    ...(deps.acceptRateLimiter !== undefined ? [deps.acceptRateLimiter] : []),
    deps.requireSession,
  ];

  router.post('/:token/accept', ...middlewares, async (req, res, next) => {
    try {
      const auth = requireAuthContext(req);
      const { token } = acceptInvitationParamsSchema.parse({
        token: req.params['token'],
      });

      const workspace = await deps.invitationService.acceptInvitation(token, {
        id: auth.user.id,
        email: auth.user.email,
      });

      req.log.info(
        {
          event: 'invitation.accepted',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          role: workspace.role,
        },
        'workspace invitation accepted',
      );

      res.status(200).json(createSuccessEnvelope({ workspace }, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
