import type { ApprovalActionResponse, SubmitApprovalBody } from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry, serializeAuditEntryDto } from '../identity/audit.repo.js';
import { enqueueOutboxEvent } from '../notifications/outbox.repo.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface ApprovalsServiceDependencies {
  db: Kysely<Database>;
  workItemsRepo?: WorkItemsRepo;
}

export interface ApprovalsService {
  submitApproval(
    workspaceId: string,
    actorUserId: string,
    workItemId: string,
    input: SubmitApprovalBody,
  ): Promise<ApprovalActionResponse>;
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
  };
}
