import type { WorkItemKind, WorkItemStatus } from '@orbitdesk/contracts';
import { AppError } from '../../lib/errors.js';

export const TERMINAL_WORK_ITEM_STATUSES: readonly WorkItemStatus[] = [
  'completed',
  'rejected',
  'cancelled',
];

export const ALLOWED_PATCH_STATUS_TRANSITIONS: Record<
  WorkItemKind,
  Record<WorkItemStatus, readonly WorkItemStatus[]>
> = {
  task: {
    open: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    in_review: [],
    completed: [],
    rejected: [],
    cancelled: [],
  },
  request: {
    open: ['in_progress', 'cancelled'],
    in_progress: ['cancelled'],
    in_review: [],
    completed: [],
    rejected: [],
    cancelled: [],
  },
};

export function isTerminalWorkItemStatus(status: WorkItemStatus): boolean {
  return TERMINAL_WORK_ITEM_STATUSES.includes(status);
}

export function getAllowedNextStatuses(
  current: WorkItemStatus,
  kind: WorkItemKind = 'task',
): readonly WorkItemStatus[] {
  return ALLOWED_PATCH_STATUS_TRANSITIONS[kind][current];
}

export function assertValidWorkItemPatch(
  currentStatus: WorkItemStatus,
  kind: WorkItemKind,
  nextStatus?: WorkItemStatus,
): void {
  if (isTerminalWorkItemStatus(currentStatus)) {
    throw new AppError({
      code: 'INVALID_STATUS_TRANSITION',
      detail: `Cannot modify a ${currentStatus} work item.`,
    });
  }

  if (nextStatus !== undefined && nextStatus !== currentStatus) {
    if (!ALLOWED_PATCH_STATUS_TRANSITIONS[kind][currentStatus].includes(nextStatus)) {
      let detail = `Cannot transition work item from '${currentStatus}' to '${nextStatus}'.`;
      if (nextStatus === 'in_review') {
        detail = 'Transition to in_review requires submitting for approval.';
      } else if (kind === 'request' && nextStatus === 'completed') {
        detail = 'Completing a request requires approval.';
      }
      throw new AppError({
        code: 'INVALID_STATUS_TRANSITION',
        detail,
      });
    }
  }
}
