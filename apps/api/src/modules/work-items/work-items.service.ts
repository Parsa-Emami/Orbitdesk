import type {
  CreateWorkItemRequest,
  CreateWorkItemResponse,
  ListWorkItemsQuery,
  ListWorkItemsResponse,
  UpdateWorkItemRequest,
  UpdateWorkItemResponse,
  WorkItem,
  WorkItemDetailResponse,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import {
  appendAuditEntry,
  createAuditRepo,
  serializeAuditEntryDto,
  type AuditRepo,
} from '../identity/audit.repo.js';
import { listWorkItemAttachments } from './attachments.service.js';
import { assertValidWorkItemPatch } from './work-item-transitions.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface WorkItemsServiceDependencies {
  db: Kysely<Database>;
  workItemsRepo?: WorkItemsRepo;
  auditRepo?: AuditRepo;
}

export interface WorkItemMutationActor {
  userId: string;
  role: WorkspaceRole;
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
    actor: WorkItemMutationActor,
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
        const isRequesterMember = await workItemsRepo.isWorkspaceMember(
          workspaceId,
          actorUserId,
          trx,
        );
        if (!isRequesterMember) {
          throw new AppError({
            code: 'WORKSPACE_ACCESS_DENIED',
            detail: 'Requester must be a member of this workspace.',
          });
        }

        if (assigneeId !== null && assigneeId !== actorUserId) {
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
          auditEntry: serializeAuditEntryDto(auditEntry),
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

      const [entries, approvals, attachments] = await Promise.all([
        auditRepo.listByWorkspace(workspaceId, { workItemId, limit: 50 }),
        workItemsRepo.listApprovals(workspaceId, workItemId),
        listWorkItemAttachments(deps.db, workspaceId, workItemId),
      ]);

      return {
        workItem,
        approvals,
        attachments,
        auditEntries: entries.map(serializeAuditEntryDto),
      };
    },

    async updateWorkItem(
      workspaceId: string,
      actor: WorkItemMutationActor,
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

        if (
          actor.role === 'member' &&
          actor.userId !== existing.requesterId &&
          actor.userId !== existing.assigneeId
        ) {
          throw new AppError({
            code: 'INSUFFICIENT_ROLE',
            detail: 'Members may only update work items they requested or are assigned to.',
          });
        }

        if (existing.status === 'in_review') {
          throw new AppError({
            code: 'WORK_ITEM_IN_REVIEW_LOCKED',
            detail: 'Work item is in review and cannot be modified until a decision is made.',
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
          assertValidWorkItemPatch(existing.status, existing.kind, input.status);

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
          actorUserId: actor.userId,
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
          auditEntry: serializeAuditEntryDto(auditEntry),
        };
      });
    },
  };
}
