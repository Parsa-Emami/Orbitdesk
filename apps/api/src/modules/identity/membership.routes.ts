import {
  createSuccessEnvelope,
  updateMemberRoleRequestSchema,
  workspaceMemberParamsSchema,
} from '@orbitdesk/contracts';
import { Router, type Request } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireWorkspaceRole } from '../../middleware/workspace-guard.js';
import type {
  AuthenticatedContext,
  MembershipContext,
  WorkspaceContext,
} from '../../types/express.d.js';
import type { MembershipService } from './membership.service.js';

export interface MembershipRouterDependencies {
  membershipService: MembershipService;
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

export function createMembershipRouter(deps: MembershipRouterDependencies): Router {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res, next) => {
    try {
      const { workspace } = requireScopedContext(req);
      const members = await deps.membershipService.listMembers(workspace.id);
      res.status(200).json(createSuccessEnvelope({ members }, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:userId', requireWorkspaceRole(['owner', 'admin']), async (req, res, next) => {
    let logContext:
      { workspaceId: string; actorUserId: string; targetUserId: string; role: string } | undefined;
    try {
      const { auth, workspace, membership } = requireScopedContext(req);
      const { userId } = workspaceMemberParamsSchema.parse({
        workspaceId: workspace.id,
        userId: req.params['userId'],
      });
      const input = updateMemberRoleRequestSchema.parse(req.body);
      logContext = {
        workspaceId: workspace.id,
        actorUserId: auth.user.id,
        targetUserId: userId,
        role: membership.role,
      };

      const result = await deps.membershipService.updateMemberRole(
        workspace.id,
        { userId: auth.user.id, role: membership.role },
        userId,
        input.role,
      );

      if (result.changed) {
        req.log.info(
          {
            event: 'membership.role_updated',
            workspaceId: workspace.id,
            actorUserId: auth.user.id,
            targetUserId: userId,
            previousRole: result.previousRole,
            newRole: result.member.role,
          },
          'workspace member role updated',
        );
      }

      res.status(200).json(createSuccessEnvelope({ member: result.member }, req.requestId));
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

  router.delete('/:userId', async (req, res, next) => {
    let logContext:
      { workspaceId: string; actorUserId: string; targetUserId: string; role: string } | undefined;
    try {
      const { auth, workspace, membership } = requireScopedContext(req);
      const { userId } = workspaceMemberParamsSchema.parse({
        workspaceId: workspace.id,
        userId: req.params['userId'],
      });
      logContext = {
        workspaceId: workspace.id,
        actorUserId: auth.user.id,
        targetUserId: userId,
        role: membership.role,
      };

      const result = await deps.membershipService.removeMember(
        workspace.id,
        { userId: auth.user.id, role: membership.role },
        userId,
      );

      req.log.info(
        {
          event: 'membership.removed',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          targetUserId: userId,
          previousRole: result.previousRole,
          selfLeave: result.selfLeave,
        },
        'workspace member removed',
      );

      res.status(204).end();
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

  return router;
}
