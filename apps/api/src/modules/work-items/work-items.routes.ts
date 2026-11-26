import {
  createCommentBodySchema,
  createSuccessEnvelope,
  createWorkItemRequestSchema,
  decideApprovalBodySchema,
  listCommentsQuerySchema,
  listWorkItemsQuerySchema,
  submitApprovalBodySchema,
  updateWorkItemRequestSchema,
  workItemIdParamsSchema,
} from '@orbitdesk/contracts';
import { Router, type Request } from 'express';
import { AppError } from '../../lib/errors.js';
import type {
  AuthenticatedContext,
  MembershipContext,
  WorkspaceContext,
} from '../../types/express.d.js';
import type { ApprovalsService } from './approvals.service.js';
import type { CommentsService } from './comments.service.js';
import type { WorkItemsService } from './work-items.service.js';

export interface WorkItemsRouterDependencies {
  workItemsService: WorkItemsService;
  approvalsService: ApprovalsService;
  commentsService?: CommentsService;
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

export function createWorkItemsRouter(deps: WorkItemsRouterDependencies): Router {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res, next) => {
    try {
      const { workspace } = requireScopedContext(req);
      const query = listWorkItemsQuerySchema.parse(req.query);
      const result = await deps.workItemsService.listWorkItems(workspace.id, query);
      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const input = createWorkItemRequestSchema.parse(req.body);
      const result = await deps.workItemsService.createWorkItem(workspace.id, auth.user.id, input);

      req.log.info(
        {
          event: 'work_item.created',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          workItemId: result.workItem.id,
          kind: result.workItem.kind,
        },
        'work item created',
      );

      res.status(201).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:workItemId', async (req, res, next) => {
    try {
      const { workspace } = requireScopedContext(req);
      const { workItemId } = workItemIdParamsSchema.parse({
        workspaceId: workspace.id,
        workItemId: req.params['workItemId'],
      });
      const result = await deps.workItemsService.getWorkItemDetail(workspace.id, workItemId);
      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:workItemId', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const { workItemId } = workItemIdParamsSchema.parse({
        workspaceId: workspace.id,
        workItemId: req.params['workItemId'],
      });
      const input = updateWorkItemRequestSchema.parse(req.body);
      const result = await deps.workItemsService.updateWorkItem(
        workspace.id,
        auth.user.id,
        workItemId,
        input,
      );

      req.log.info(
        {
          event: 'work_item.updated',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          workItemId: result.workItem.id,
          action: result.auditEntry.action,
          version: result.workItem.version,
        },
        'work item updated',
      );

      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:workItemId/submit-approval', async (req, res, next) => {
    try {
      const { auth, workspace } = requireScopedContext(req);
      const { workItemId } = workItemIdParamsSchema.parse({
        workspaceId: workspace.id,
        workItemId: req.params['workItemId'],
      });
      const input = submitApprovalBodySchema.parse(req.body);
      const result = await deps.approvalsService.submitApproval(
        workspace.id,
        auth.user.id,
        workItemId,
        input,
      );

      req.log.info(
        {
          event: 'approval.submitted',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          workItemId: result.workItem.id,
          approvalId: result.approval.id,
          approverId: result.approval.approverId,
          version: result.workItem.version,
        },
        'work item submitted for approval',
      );

      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:workItemId/approval/decide', async (req, res, next) => {
    try {
      const { auth, workspace, membership } = requireScopedContext(req);
      const { workItemId } = workItemIdParamsSchema.parse({
        workspaceId: workspace.id,
        workItemId: req.params['workItemId'],
      });
      const input = decideApprovalBodySchema.parse(req.body);
      const result = await deps.approvalsService.decideApproval(
        workspace.id,
        { userId: auth.user.id, role: membership.role },
        workItemId,
        input,
      );

      req.log.info(
        {
          event: 'approval.decided',
          workspaceId: workspace.id,
          actorUserId: auth.user.id,
          workItemId: result.workItem.id,
          approvalId: result.approval.id,
          decision: result.approval.status,
          version: result.workItem.version,
        },
        'work item approval decided',
      );

      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      if (
        err instanceof AppError &&
        (err.code === 'SELF_APPROVAL_FORBIDDEN' || err.code === 'INSUFFICIENT_ROLE')
      ) {
        req.log.warn(
          {
            event: `security.${err.code.toLowerCase()}`,
            workspaceId: req.workspace?.id,
            actorUserId: req.auth?.user.id,
            workItemId: req.params['workItemId'],
          },
          err.detail,
        );
      }
      next(err);
    }
  });

  if (deps.commentsService !== undefined) {
    const commentsService = deps.commentsService;

    router.get('/:workItemId/comments', async (req, res, next) => {
      try {
        const { workspace } = requireScopedContext(req);
        const { workItemId } = workItemIdParamsSchema.parse({
          workspaceId: workspace.id,
          workItemId: req.params['workItemId'],
        });
        const query = listCommentsQuerySchema.parse(req.query);
        const result = await commentsService.listComments(workspace.id, workItemId, query);
        res.status(200).json(createSuccessEnvelope(result, req.requestId));
      } catch (err) {
        next(err);
      }
    });

    router.post('/:workItemId/comments', async (req, res, next) => {
      try {
        const { auth, workspace } = requireScopedContext(req);
        const { workItemId } = workItemIdParamsSchema.parse({
          workspaceId: workspace.id,
          workItemId: req.params['workItemId'],
        });
        const input = createCommentBodySchema.parse(req.body);
        const result = await commentsService.createComment(
          workspace.id,
          auth.user.id,
          workItemId,
          input,
        );

        req.log.info(
          {
            event: 'comment.created',
            workspaceId: workspace.id,
            actorUserId: auth.user.id,
            workItemId,
            commentId: result.comment.id,
          },
          'work item comment created',
        );

        res.status(201).json(createSuccessEnvelope(result, req.requestId));
      } catch (err) {
        next(err);
      }
    });
  }

  return router;
}
