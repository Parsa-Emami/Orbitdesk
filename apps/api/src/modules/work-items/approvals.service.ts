import type {
  ApprovalActionResponse,
  ApprovalDecision,
  DecideApprovalBody,
  SubmitApprovalBody,
  WorkItemStatus,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry, serializeAuditEntryDto } from '../identity/audit.repo.js';
import { enqueueOutboxEvent } from '../notifications/outbox.repo.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface ApprovalsServiceDependencies {
  db: Kysely<Database>;
  workItemsRepo?: WorkItemsRepo;
}

export interface ApprovalDecisionActor {
  userId: string;
  role: WorkspaceRole;
}

export interface ApprovalsService {
  submitApproval(
    workspaceId: string,
    actorUserId: string,
    workItemId: string,
    input: SubmitApprovalBody,
  ): Promise<ApprovalActionResponse>;
  decideApproval(
    workspaceId: string,
    actor: ApprovalDecisionActor,
    workItemId: string,
    input: DecideApprovalBody,
  ): Promise<ApprovalActionResponse>;
}

const DECISION_TO_WORK_ITEM_STATUS: Record<ApprovalDecision, WorkItemStatus> = {
  approved: 'completed',
  changes_requested: 'open',
  rejected: 'rejected',
};

export async function unassignPendingApprover(
  executor: Kysely<Database>,
  workspaceId: string,
  userId: string,
): Promise<void> {
  await executor
    .updateTable('approvals')
    .set({
      approver_id: null,
      updated_at: sql<Date>`now()`,
    })
    .where('workspace_id', '=', workspaceId)
    .where('status', '=', 'pending')
    .where('approver_id', '=', userId)
    .execute();
}

export async function clearMemberWorkItemAssignments(
  executor: Kysely<Database>,
  workspaceId: string,
  userId: string,
): Promise<void> {
  await executor
    .updateTable('work_items')
    .set({
      assignee_id: null,
      updated_at: sql<Date>`now()`,
    })
    .where('workspace_id', '=', workspaceId)
    .where('assignee_id', '=', userId)
    .execute();
}

function collectRecipientIds(
  candidates: readonly string[],
  excludedUserIds: readonly string[],
): string[] {
  const excluded = new Set(excludedUserIds);
  return candidates.filter((userId) => !excluded.has(userId));
}

export function createApprovalsService(deps: ApprovalsServiceDependencies): ApprovalsService {
  const workItemsRepo = deps.workItemsRepo ?? createWorkItemsRepo(deps.db);

  return {
    async submitApproval(
      workspaceId: string,
      actorUserId: string,
      workItemId: string,
      input: SubmitApprovalBody,
    ): Promise<ApprovalActionResponse> {
      const approverId = input.approverId ?? null;

      return deps.db.transaction().execute(async (trx) => {
        const existing = await workItemsRepo.findById(workspaceId, workItemId, trx);
        if (existing === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Work item not found.',
          });
        }

        if (existing.version === input.version) {
          if (existing.status !== 'open' && existing.status !== 'in_progress') {
            throw new AppError({
              code: 'INVALID_STATUS_TRANSITION',
              detail: 'Only open or in_progress work items can be submitted for approval.',
            });
          }

          if (approverId !== null) {
            if (approverId === existing.requesterId) {
              throw new AppError({
                code: 'SELF_APPROVAL_FORBIDDEN',
                detail: 'A work item requester cannot be their own approver.',
              });
            }

            const isMember = await workItemsRepo.isWorkspaceMember(workspaceId, approverId, trx);
            if (!isMember) {
              throw new AppError({
                code: 'VALIDATION_ERROR',
                detail: 'Approver must be a member of this workspace.',
                errors: [
                  {
                    field: 'approverId',
                    message: 'Approver must be a member of this workspace.',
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
            title: existing.title,
            description: existing.description,
            status: 'in_review',
            priority: existing.priority,
            assigneeId: existing.assigneeId,
            dueAt: existing.dueAt !== null ? new Date(existing.dueAt) : null,
          },
          trx,
        );

        if (updated === undefined) {
          throw new AppError({
            code: 'VERSION_CONFLICT',
            detail: 'Work item was modified by another request. Reload the latest version.',
          });
        }

        const approval = await workItemsRepo.insertApproval(
          workspaceId,
          {
            workItemId: updated.id,
            requestedByUserId: actorUserId,
            approverId,
          },
          trx,
        );

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId,
          entityType: 'approval',
          entityId: approval.id,
          action: 'approval.submitted',
          metadata: {
            workItemId: updated.id,
            approverId,
            previousStatus: existing.status,
            previousVersion: existing.version,
            newVersion: updated.version,
          },
        });

        const candidateApproverIds =
          approverId !== null
            ? [approverId]
            : await workItemsRepo.listApproverCandidateIds(workspaceId, existing.requesterId, trx);

        const recipientIds = collectRecipientIds(candidateApproverIds, [
          existing.requesterId,
          actorUserId,
        ]);

        for (const recipientUserId of recipientIds) {
          await enqueueOutboxEvent(trx, {
            workspaceId,
            idempotencyKey: `approval.submitted:${approval.id}:${recipientUserId}`,
            eventType: 'approval.submitted',
            payload: {
              recipientUserId,
              workItemId: updated.id,
              workItemTitle: updated.title,
              approvalId: approval.id,
              requestedByUserId: actorUserId,
            },
          });
        }

        return {
          workItem: updated,
          approval,
          auditEntry: serializeAuditEntryDto(auditEntry),
        };
      });
    },

    async decideApproval(
      workspaceId: string,
      actor: ApprovalDecisionActor,
      workItemId: string,
      input: DecideApprovalBody,
    ): Promise<ApprovalActionResponse> {
      return deps.db.transaction().execute(async (trx) => {
        const existing = await workItemsRepo.findByIdForUpdate(workspaceId, workItemId, trx);
        if (existing === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Work item not found.',
          });
        }

        if (actor.userId === existing.requesterId) {
          throw new AppError({
            code: 'SELF_APPROVAL_FORBIDDEN',
            detail: 'A work item requester cannot decide their own approval.',
          });
        }

        const approvals = await workItemsRepo.listApprovals(workspaceId, workItemId, trx);
        const pendingApproval = approvals.find((a) => a.status === 'pending');
        const latestApproval = approvals[0];

        if (actor.role === 'member') {
          const isDesignatedApprover =
            pendingApproval !== undefined
              ? pendingApproval.approverId === actor.userId
              : latestApproval?.approverId === actor.userId;

          if (!isDesignatedApprover) {
            throw new AppError({
              code: 'INSUFFICIENT_ROLE',
              detail:
                'Only workspace Owners, Admins, or the designated approver can decide this approval.',
            });
          }
        }

        if (pendingApproval === undefined) {
          if (
            latestApproval !== undefined &&
            (existing.status === 'completed' ||
              existing.status === 'rejected' ||
              existing.version !== input.version)
          ) {
            throw new AppError({
              code: 'APPROVAL_ALREADY_DECIDED',
              detail: 'This approval has already been decided. Reload the latest version.',
            });
          }

          if (existing.version !== input.version) {
            throw new AppError({
              code: 'VERSION_CONFLICT',
              detail: 'Work item was modified by another request. Reload the latest version.',
            });
          }

          throw new AppError({
            code: 'INVALID_STATUS_TRANSITION',
            detail: 'Work item is not in review with a pending approval.',
          });
        }

        if (existing.status !== 'in_review') {
          throw new AppError({
            code: 'INVALID_STATUS_TRANSITION',
            detail: 'Work item must be in_review to record an approval decision.',
          });
        }

        if (existing.version !== input.version) {
          throw new AppError({
            code: 'VERSION_CONFLICT',
            detail: 'Work item was modified by another request. Reload the latest version.',
          });
        }

        const updatedApproval = await workItemsRepo.decidePendingApproval(
          workspaceId,
          pendingApproval.id,
          {
            decision: input.decision,
            decidedByUserId: actor.userId,
            rationale: input.rationale ?? null,
          },
          trx,
        );

        if (updatedApproval === undefined) {
          throw new AppError({
            code: 'APPROVAL_ALREADY_DECIDED',
            detail: 'This approval has already been decided. Reload the latest version.',
          });
        }

        const nextStatus = DECISION_TO_WORK_ITEM_STATUS[input.decision];
        const updatedWorkItem = await workItemsRepo.updateWithVersion(
          workspaceId,
          workItemId,
          input.version,
          {
            title: existing.title,
            description: existing.description,
            status: nextStatus,
            priority: existing.priority,
            assigneeId: existing.assigneeId,
            dueAt: existing.dueAt !== null ? new Date(existing.dueAt) : null,
          },
          trx,
        );

        if (updatedWorkItem === undefined) {
          throw new AppError({
            code: 'VERSION_CONFLICT',
            detail: 'Work item was modified by another request. Reload the latest version.',
          });
        }

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId: actor.userId,
          entityType: 'approval',
          entityId: updatedApproval.id,
          action: 'approval.decided',
          metadata: {
            workItemId: updatedWorkItem.id,
            decision: input.decision,
            rationale: updatedApproval.rationale,
            previousStatus: existing.status,
            newStatus: updatedWorkItem.status,
            previousVersion: existing.version,
            newVersion: updatedWorkItem.version,
          },
        });

        const recipientIds = collectRecipientIds([existing.requesterId], [actor.userId]);
        for (const recipientUserId of recipientIds) {
          await enqueueOutboxEvent(trx, {
            workspaceId,
            idempotencyKey: `approval.decided:${updatedApproval.id}:${recipientUserId}`,
            eventType: 'approval.decided',
            payload: {
              recipientUserId,
              workItemId: updatedWorkItem.id,
              workItemTitle: updatedWorkItem.title,
              approvalId: updatedApproval.id,
              decision: input.decision,
              decidedByUserId: actor.userId,
              rationale: updatedApproval.rationale,
            },
          });
        }

        return {
          workItem: updatedWorkItem,
          approval: updatedApproval,
          auditEntry: serializeAuditEntryDto(auditEntry),
        };
      });
    },
  };
}
