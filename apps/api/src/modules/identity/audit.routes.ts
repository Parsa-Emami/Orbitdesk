import { createSuccessEnvelope, listAuditEntriesQuerySchema } from '@orbitdesk/contracts';
import { Router, type Request } from 'express';
import { AppError } from '../../lib/errors.js';
import type { WorkspaceContext } from '../../types/express.d.js';
import { listWorkspaceAuditEntriesPage, type AuditRepo } from './audit.repo.js';

export interface AuditRouterDependencies {
  auditRepo: AuditRepo;
}

function requireWorkspaceContext(req: Request): WorkspaceContext {
  if (req.auth === undefined) {
    throw new AppError({
      code: 'UNAUTHENTICATED',
      detail: 'Authentication is required.',
    });
  }
  if (req.workspace === undefined || req.membership === undefined) {
    throw new AppError({
      code: 'WORKSPACE_ACCESS_DENIED',
      detail: 'You do not have access to this workspace.',
    });
  }
  return req.workspace;
}

export function createAuditRouter(deps: AuditRouterDependencies): Router {
  const router = Router({ mergeParams: true });

  router.get('/', async (req, res, next) => {
    try {
      const workspace = requireWorkspaceContext(req);
      const query = listAuditEntriesQuerySchema.parse(req.query);
      const result = await listWorkspaceAuditEntriesPage(deps.auditRepo, workspace.id, query);
      res.status(200).json(createSuccessEnvelope(result, req.requestId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
