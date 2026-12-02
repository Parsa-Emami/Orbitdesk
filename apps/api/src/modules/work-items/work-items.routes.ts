import { randomUUID } from 'node:crypto';
import {
  MAX_ATTACHMENT_BYTES,
  createAttachmentBodySchema,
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
import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import type {
  AuthenticatedContext,
  MembershipContext,
  WorkspaceContext,
} from '../../types/express.d.js';
import type { ApprovalsService } from './approvals.service.js';
import { buildContentDisposition, type AttachmentsService } from './attachments.service.js';
import type { CommentsService } from './comments.service.js';
import { assertValidStorageKey, InvalidStorageKeyError } from './storage-adapter.js';
import type { WorkItemsService } from './work-items.service.js';

export interface WorkItemsRouterDependencies {
  workItemsService: WorkItemsService;
  approvalsService: ApprovalsService;
  commentsService?: CommentsService;
  attachmentsService?: AttachmentsService;
}

export interface StubStorageRouterDependencies {
  attachmentsService: AttachmentsService;
  requireSession: RequestHandler;
}

const attachmentIdParamsSchema = workItemIdParamsSchema.extend({
  attachmentId: z.string().uuid(),
});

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
      const { auth, workspace, membership } = requireScopedContext(req);
      const { workItemId } = workItemIdParamsSchema.parse({
        workspaceId: workspace.id,
        workItemId: req.params['workItemId'],
      });
      const input = updateWorkItemRequestSchema.parse(req.body);
      const result = await deps.workItemsService.updateWorkItem(
        workspace.id,
        { userId: auth.user.id, role: membership.role },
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
      if (err instanceof AppError && err.code === 'INSUFFICIENT_ROLE') {
        req.log.warn(
          {
            event: 'security.insufficient_role',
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

  if (deps.attachmentsService !== undefined) {
    const attachmentsService = deps.attachmentsService;

    router.post('/:workItemId/attachments', async (req, res, next) => {
      try {
        const { auth, workspace } = requireScopedContext(req);
        const { workItemId } = workItemIdParamsSchema.parse({
          workspaceId: workspace.id,
          workItemId: req.params['workItemId'],
        });
        const input = createAttachmentBodySchema.parse(req.body);
        const result = await attachmentsService.registerAttachment(
          workspace.id,
          auth.user.id,
          workItemId,
          input,
        );

        req.log.info(
          {
            event: 'attachment.created',
            workspaceId: workspace.id,
            actorUserId: auth.user.id,
            workItemId,
            attachmentId: result.attachment.id,
            mimeType: result.attachment.mimeType,
            byteSize: result.attachment.byteSize,
          },
          'work item attachment registered',
        );

        res.status(201).json(createSuccessEnvelope(result, req.requestId));
      } catch (err) {
        next(err);
      }
    });

    router.get('/:workItemId/attachments/:attachmentId/download', async (req, res, next) => {
      try {
        const { workspace } = requireScopedContext(req);
        const { workItemId, attachmentId } = attachmentIdParamsSchema.parse({
          workspaceId: workspace.id,
          workItemId: req.params['workItemId'],
          attachmentId: req.params['attachmentId'],
        });
        const { attachment, data } = await attachmentsService.downloadAttachment(
          workspace.id,
          workItemId,
          attachmentId,
        );

        res.setHeader('Content-Type', attachment.mimeType);
        res.setHeader('Content-Disposition', buildContentDisposition(attachment.fileName));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Length', String(data.length));
        res.status(200).send(data);
      } catch (err) {
        next(err);
      }
    });
  }

  return router;
}

export function createStubStorageRouter(deps: StubStorageRouterDependencies): Router {
  const router = Router();

  router.use(deps.requireSession);

  router.put(
    '/:storageKey',
    (req, _res, next) => {
      try {
        assertValidStorageKey(req.params['storageKey'] ?? '');
        next();
      } catch (err) {
        next(err);
      }
    },
    express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }),
    async (req, res, next) => {
      try {
        if (req.auth === undefined) {
          throw new AppError({
            code: 'UNAUTHENTICATED',
            detail: 'Authentication is required.',
          });
        }

        const storageKey = req.params['storageKey'] ?? '';
        const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const result = await deps.attachmentsService.uploadStubObject(
          req.auth.user.id,
          storageKey,
          data,
        );

        req.log.info(
          {
            event: 'attachment.uploaded',
            actorUserId: req.auth.user.id,
            storageKey: result.storageKey,
            byteSize: result.byteSize,
          },
          'attachment uploaded to stub storage',
        );

        res.status(200).json(createSuccessEnvelope(result, req.requestId));
      } catch (err) {
        next(err);
      }
    },
  );

  router.put('*', (_req, _res, next) => {
    next(new InvalidStorageKeyError('Storage key must be a single valid path segment.'));
  });

  const stubStorageErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const requestId = req.requestId || `req_${randomUUID()}`;

    if (err instanceof InvalidStorageKeyError) {
      res.setHeader('X-Request-Id', requestId);
      res.setHeader('Content-Type', 'application/problem+json');
      res.status(400).json({
        type: 'https://orbitdesk.internal/problems/invalid-storage-key',
        title: 'Invalid Storage Key',
        status: 400,
        detail: err.message,
        code: 'INVALID_STORAGE_KEY',
        requestId,
      });
      return;
    }

    const bodyParserError = err as { type?: string; status?: number };
    if (bodyParserError?.type === 'entity.too.large' || bodyParserError?.status === 413) {
      res.setHeader('X-Request-Id', requestId);
      res.setHeader('Content-Type', 'application/problem+json');
      res.status(413).json({
        type: 'https://orbitdesk.internal/problems/payload-too-large',
        title: 'Payload Too Large',
        status: 413,
        detail: `Attachment payload exceeds maximum allowed size of ${MAX_ATTACHMENT_BYTES} bytes.`,
        code: 'PAYLOAD_TOO_LARGE',
        requestId,
      });
      return;
    }

    next(err);
  };

  router.use(stubStorageErrorHandler);

  return router;
}
