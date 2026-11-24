import type { WorkItemStatus } from '@orbitdesk/contracts';
import { AppError } from '../../lib/errors.js';

export const ALLOWED_PATCH_STATUS_TRANSITIONS: Record<WorkItemStatus, readonly WorkItemStatus[]> = {
  open: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  in_review: ['cancelled'],
  completed: [],
  rejected: [],
  cancelled: [],
};

export function getAllowedNextStatuses(current: WorkItemStatus): readonly WorkItemStatus[] {
  return ALLOWED_PATCH_STATUS_TRANSITIONS[current];
}

export function assertValidWorkItemPatch(
  currentStatus: WorkItemStatus,
  nextStatus?: WorkItemStatus,
): void {
  if (currentStatus === 'cancelled') {
    throw new AppError({
      code: 'INVALID_STATUS_TRANSITION',
      detail: 'Cannot modify a cancelled work item.',
    });
  }

  if (nextStatus !== undefined && nextStatus !== currentStatus) {
    if (!ALLOWED_PATCH_STATUS_TRANSITIONS[currentStatus].includes(nextStatus)) {
      throw new AppError({
        code: 'INVALID_STATUS_TRANSITION',
        detail:
          nextStatus === 'in_review'
            ? 'Transition to in_review requires submitting for approval.'
            : `Cannot transition work item from '${currentStatus}' to '${nextStatus}'.`,
      });
    }
  }
}
