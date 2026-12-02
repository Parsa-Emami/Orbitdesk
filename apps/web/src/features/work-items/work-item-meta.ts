import type {
  ApprovalStatus,
  AuditEntryDto,
  WorkItemKind,
  WorkItemPriority,
  WorkItemStatus,
  WorkspaceMember,
} from '@orbitdesk/contracts';
import type { BadgeVariant, ButtonVariant } from '@orbitdesk/ui';

export const WORK_ITEM_KIND_META: Record<WorkItemKind, { label: string; variant: BadgeVariant }> = {
  request: { label: 'Request', variant: 'info' },
  task: { label: 'Task', variant: 'neutral' },
};

export const WORK_ITEM_STATUS_META: Record<
  WorkItemStatus,
  { label: string; variant: BadgeVariant }
> = {
  open: { label: 'Open', variant: 'info' },
  in_progress: { label: 'In Progress', variant: 'info' },
  in_review: { label: 'In Review', variant: 'warning' },
  completed: { label: 'Completed', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'danger' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
};

export const WORK_ITEM_PRIORITY_META: Record<
  WorkItemPriority,
  { label: string; variant: BadgeVariant }
> = {
  low: { label: 'Low', variant: 'neutral' },
  medium: { label: 'Medium', variant: 'info' },
  high: { label: 'High', variant: 'warning' },
  urgent: { label: 'Urgent', variant: 'danger' },
};

export const APPROVAL_STATUS_META: Record<
  ApprovalStatus,
  { label: string; variant: BadgeVariant }
> = {
  pending: { label: 'Pending', variant: 'info' },
  approved: { label: 'Approved', variant: 'success' },
  changes_requested: { label: 'Changes Requested', variant: 'warning' },
  rejected: { label: 'Rejected', variant: 'danger' },
};

export const ALLOWED_STATUS_TRANSITIONS_BY_KIND: Record<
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

export function getAllowedStatusTransitions(
  kind: WorkItemKind,
  status: WorkItemStatus,
): readonly WorkItemStatus[] {
  return ALLOWED_STATUS_TRANSITIONS_BY_KIND[kind][status];
}

export const STATUS_TRANSITION_BUTTONS: Partial<
  Record<WorkItemStatus, { label: string; variant: ButtonVariant }>
> = {
  in_progress: { label: 'Start Work', variant: 'primary' },
  completed: { label: 'Mark Completed', variant: 'primary' },
  cancelled: { label: 'Cancel Work Item', variant: 'danger' },
};

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'none';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

export function createMemberNameIndex(members: readonly WorkspaceMember[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const member of members) {
    index.set(member.userId, member.displayName);
  }
  return index;
}

export function formatAuditSummary(entry: AuditEntryDto): string {
  const changes = entry.metadata['changes'];
  if (typeof changes === 'object' && changes !== null && !Array.isArray(changes)) {
    const parts: string[] = [];
    for (const [field, diff] of Object.entries(changes as Record<string, unknown>)) {
      if (typeof diff === 'object' && diff !== null && 'from' in diff && 'to' in diff) {
        const typedDiff = diff as { from?: unknown; to?: unknown };
        parts.push(
          `${field}: ${formatDiffValue(typedDiff.from)} → ${formatDiffValue(typedDiff.to)}`,
        );
      } else if (typeof diff === 'object' && diff !== null && 'previous' in diff && 'new' in diff) {
        const typedDiff = diff as { previous?: unknown; new?: unknown };
        parts.push(
          `${field}: ${formatDiffValue(typedDiff.previous)} → ${formatDiffValue(typedDiff.new)}`,
        );
      } else {
        parts.push(`${field}: ${formatDiffValue(diff)}`);
      }
    }
    if (parts.length > 0) {
      return `${entry.action} (${parts.join(', ')})`;
    }
  }
  return entry.action;
}
