import { workspaceIdParamsSchema, type WorkspaceRole } from '@orbitdesk/contracts';
import type { RequestHandler } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../db/types.js';
import { AppError } from '../lib/errors.js';
import { recordCrossWorkspaceDenial } from '../lib/metrics.js';

export interface WorkspaceGuardDependencies {
  db: Kysely<Database>;
}

/**
 * Enforces URL-scoped live workspace membership on `/api/workspaces/:workspaceId/*` routes.
 * Re-queries `memberships` joined with `workspaces` on every request so role downgrades or
 * removals take effect immediately.
 */
export function createWorkspaceGuardMiddleware(deps: WorkspaceGuardDependencies): RequestHandler {
  return async (req, _res, next) => {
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

      const { workspaceId } = workspaceIdParamsSchema.parse({
        workspaceId: req.params['workspaceId'],
      });

      const row = await deps.db
        .selectFrom('memberships')
        .innerJoin('workspaces', 'workspaces.id', 'memberships.workspace_id')
        .select([
          'workspaces.id as workspace_id',
          'workspaces.slug as workspace_slug',
          'workspaces.name as workspace_name',
          'workspaces.created_by_user_id as workspace_created_by_user_id',
          'workspaces.created_at as workspace_created_at',
          'workspaces.updated_at as workspace_updated_at',
          'memberships.id as membership_id',
          'memberships.user_id as membership_user_id',
          'memberships.role as membership_role',
          'memberships.created_at as membership_created_at',
          'memberships.updated_at as membership_updated_at',
        ])
        .where('memberships.workspace_id', '=', workspaceId)
        .where('memberships.user_id', '=', auth.user.id)
        .executeTakeFirst();

      if (row === undefined) {
        recordCrossWorkspaceDenial();
        req.log.warn(
          {
            event: 'security.workspace_access_denied',
            workspaceId,
            actorUserId: auth.user.id,
          },
          'workspace access denied',
        );
        next(
          new AppError({
            code: 'WORKSPACE_ACCESS_DENIED',
            detail: 'You do not have access to this workspace.',
          }),
        );
        return;
      }

      req.workspace = {
        id: row.workspace_id,
        slug: row.workspace_slug,
        name: row.workspace_name,
        createdByUserId: row.workspace_created_by_user_id,
        createdAt: row.workspace_created_at,
        updatedAt: row.workspace_updated_at,
      };

      req.membership = {
        id: row.membership_id,
        workspaceId: row.workspace_id,
        userId: row.membership_user_id,
        role: row.membership_role,
        createdAt: row.membership_created_at,
        updatedAt: row.membership_updated_at,
      };

      req.log = req.log.child({
        workspaceId: row.workspace_id,
        actorUserId: auth.user.id,
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireWorkspaceMember = createWorkspaceGuardMiddleware;

/**
 * Enforces that the authenticated workspace member holds one of the allowed roles.
 * Must run after `requireWorkspaceMember`.
 */
export function requireWorkspaceRole(allowedRoles: readonly WorkspaceRole[]): RequestHandler {
  return (req, _res, next) => {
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

    const membership = req.membership;
    if (membership === undefined) {
      next(
        new AppError({
          code: 'WORKSPACE_ACCESS_DENIED',
          detail: 'You do not have access to this workspace.',
        }),
      );
      return;
    }

    if (!allowedRoles.includes(membership.role)) {
      req.log.warn(
        {
          event: 'security.insufficient_role',
          workspaceId: membership.workspaceId,
          actorUserId: auth.user.id,
          role: membership.role,
        },
        'insufficient workspace role',
      );
      next(
        new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Your workspace role does not permit this action.',
        }),
      );
      return;
    }

    next();
  };
}
