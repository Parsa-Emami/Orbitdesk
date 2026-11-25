import type {
  AuditEntryDto,
  CreateWorkItemRequest,
  CreateWorkItemResponse,
  ListWorkItemsQuery,
  ListWorkItemsResponse,
  UpdateWorkItemRequest,
  UpdateWorkItemResponse,
  WorkItem,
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
import { assertValidWorkItemPatch } from './work-item-transitions.js';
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
  updateWorkItem(
    workspaceId: string,
    actorUserId: string,
    workItemId: string,
    input: UpdateWorkItemRequest,
  ): Promise<UpdateWorkItemResponse>;
}

const DIFFABLE_FIELDS = [
  'title',
  'description',
  'status',
  'priority',
  'assigneeId',
  'dueAt',
] as const;

function computeWorkItemChanges(
  previous: WorkItem,
  next: WorkItem,
): Record<string, { previous: unknown; new: unknown }> {
  const changes: Record<string, { previous: unknown; new: unknown }> = {};
  for (const field of DIFFABLE_FIELDS) {
    if (previous[field] !== next[field]) {
      changes[field] = {
        previous: previous[field],
        new: next[field],
      };
    }
  }
  return changes;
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

      const [entries, approvals] = await Promise.all([
        auditRepo.listByWorkspace(workspaceId, {
          entityType: 'work_item',
          entityId: workItemId,
          limit: 50,
        }),
        workItemsRepo.listApprovals(workspaceId, workItemId),
      ]);

      return {
        workItem,
        approvals,
        auditEntries: entries.map(serializeAuditEntry),
      };
    },

    async updateWorkItem(
      workspaceId: string,
      actorUserId: string,
      workItemId: string,
      input: UpdateWorkItemRequest,
    ): Promise<UpdateWorkItemResponse> {
      return deps.db.transaction().execute(async (trx) => {
        const existing = await workItemsRepo.findById(workspaceId, workItemId, trx);
        if (existing === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Work item not found.',
          });
        }

        const title = input.title !== undefined ? input.title.trim() : existing.title;
        const description =
          input.description !== undefined ? input.description : existing.description;
        const status = input.status !== undefined ? input.status : existing.status;
        const priority = input.priority !== undefined ? input.priority : existing.priority;
        const assigneeId = input.assigneeId !== undefined ? input.assigneeId : existing.assigneeId;
        const dueAt =
          input.dueAt !== undefined
            ? input.dueAt !== null
              ? new Date(input.dueAt)
              : null
            : existing.dueAt !== null
              ? new Date(existing.dueAt)
              : null;

        if (existing.version === input.version) {
          assertValidWorkItemPatch(existing.status, input.status);

          if (assigneeId !== null && assigneeId !== existing.assigneeId) {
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
        }

        const updated = await workItemsRepo.updateWithVersion(
          workspaceId,
          workItemId,
          input.version,
          {
            title,
            description,
            status,
            priority,
            assigneeId,
            dueAt,
          },
          trx,
        );

        if (updated === undefined) {
          throw new AppError({
            code: 'VERSION_CONFLICT',
            detail: 'Work item was modified by another request. Reload the latest version.',
          });
        }

        const changes = computeWorkItemChanges(existing, updated);
        const action =
          existing.status !== updated.status
            ? updated.status === 'cancelled'
              ? 'work_item.cancelled'
              : 'work_item.status_changed'
            : 'work_item.updated';

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId,
          entityType: 'work_item',
          entityId: updated.id,
          action,
          metadata: {
            previousVersion: existing.version,
            newVersion: updated.version,
            changes,
          },
        });

        return {
          workItem: updated,
          auditEntry: serializeAuditEntry(auditEntry),
        };
      });
    },
  };
}
