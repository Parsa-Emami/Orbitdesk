import type {
  AuditEntryDto,
  CreateWorkItemRequest,
  CreateWorkItemResponse,
  ListWorkItemsQuery,
  ListWorkItemsResponse,
  WorkItemDetailResponse,
} from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import {
  appendAuditEntry,
  createAuditRepo,
  type AuditEntry,
  type AuditRepo,
} from '../identity/audit.repo.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface WorkItemsServiceDependencies {
  db: Kysely<Database>;
  workItemsRepo?: WorkItemsRepo;
  auditRepo?: AuditRepo;
}

export interface WorkItemsService {
  createWorkItem(
    workspaceId: string,
    actorUserId: string,
    input: CreateWorkItemRequest,
  ): Promise<CreateWorkItemResponse>;
  listWorkItems(workspaceId: string, query?: ListWorkItemsQuery): Promise<ListWorkItemsResponse>;
  getWorkItemDetail(workspaceId: string, workItemId: string): Promise<WorkItemDetailResponse>;
}

function serializeAuditEntry(entry: AuditEntry): AuditEntryDto {
  return {
    id: entry.id,
    workspaceId: entry.workspaceId,
    actorUserId: entry.actorUserId,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    metadata: entry.metadata,
    createdAt: entry.createdAt.toISOString(),
  };
}

export function createWorkItemsService(deps: WorkItemsServiceDependencies): WorkItemsService {
  const workItemsRepo = deps.workItemsRepo ?? createWorkItemsRepo(deps.db);
  const auditRepo = deps.auditRepo ?? createAuditRepo(deps.db);

  return {
    async createWorkItem(
      workspaceId: string,
      actorUserId: string,
      input: CreateWorkItemRequest,
    ): Promise<CreateWorkItemResponse> {
      const assigneeId = input.assigneeId ?? null;
      const dueAt =
        input.dueAt !== undefined && input.dueAt !== null ? new Date(input.dueAt) : null;

      return deps.db.transaction().execute(async (trx) => {
        if (assigneeId !== null) {
          const isMember = await workItemsRepo.isWorkspaceMember(workspaceId, assigneeId, trx);
          if (!isMember) {
            throw new AppError({
              code: 'VALIDATION_ERROR',
              detail: 'Assignee must be a member of this workspace.',
              errors: [
                {
                  field: 'assigneeId',
                  message: 'Assignee must be a member of this workspace.',
                },
              ],
            });
          }
        }

        const workItem = await workItemsRepo.insert(
          workspaceId,
          {
            kind: input.kind,
            title: input.title.trim(),
            description: input.description ?? '',
            priority: input.priority ?? 'medium',
            requesterId: actorUserId,
            assigneeId,
            dueAt,
          },
          trx,
        );

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId,
          entityType: 'work_item',
          entityId: workItem.id,
          action: 'work_item.created',
          metadata: {
            kind: workItem.kind,
            status: workItem.status,
            priority: workItem.priority,
            title: workItem.title,
            assigneeId: workItem.assigneeId,
          },
        });

        return {
          workItem,
          auditEntry: serializeAuditEntry(auditEntry),
        };
      });
    },

    async listWorkItems(
      workspaceId: string,
      query: ListWorkItemsQuery = {},
    ): Promise<ListWorkItemsResponse> {
      return workItemsRepo.list(workspaceId, query);
    },

    async getWorkItemDetail(
      workspaceId: string,
      workItemId: string,
    ): Promise<WorkItemDetailResponse> {
      const workItem = await workItemsRepo.findById(workspaceId, workItemId);
      if (workItem === undefined) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Work item not found.',
        });
      }

      const entries = await auditRepo.listByWorkspace(workspaceId, {
        entityType: 'work_item',
        entityId: workItemId,
        limit: 50,
      });

      return {
        workItem,
        auditEntries: entries.map(serializeAuditEntry),
      };
    },
  };
}
