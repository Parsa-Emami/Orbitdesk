'use client';

import * as React from 'react';
import type {
  Approval,
  ApprovalActionResponse,
  AttachmentMetadata,
  AuditEntryDto,
  CreateAttachmentResponse,
  CreateCommentResponse,
  WorkItem,
  WorkItemStatus,
  WorkspaceMember,
} from '@orbitdesk/contracts';
import { Alert, Badge, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import {
  ApiClientError,
  getWorkItemDetail,
  listWorkspaceMembers,
  updateWorkItem,
} from '../../lib/api-client.js';
import { useWorkspaceContext } from '../workspace/workspace-context.js';
import { ApprovalPanel } from './approval-panel.js';
import { AttachmentsPanel } from './attachments-panel.js';
import { CommentsPanel } from './comments-panel.js';
import {
  APPROVAL_STATUS_META,
  STATUS_TRANSITION_BUTTONS,
  WORK_ITEM_KIND_META,
  WORK_ITEM_PRIORITY_META,
  WORK_ITEM_STATUS_META,
  formatAuditSummary,
  formatDateTime,
  getAllowedStatusTransitions,
} from './work-item-meta.js';

export interface WorkItemDetailProps {
  workItemId: string;
}

interface AlertState {
  variant: 'error' | 'warning';
  title: string;
  detail: string;
  requestId?: string | undefined;
  isVersionConflict?: boolean | undefined;
}

export function WorkItemDetail({ workItemId }: WorkItemDetailProps) {
  const { activeWorkspace, user } = useWorkspaceContext();

  const [workItem, setWorkItem] = React.useState<WorkItem | null>(null);
  const [approvals, setApprovals] = React.useState<Approval[]>([]);
  const [attachments, setAttachments] = React.useState<AttachmentMetadata[]>([]);
  const [auditEntries, setAuditEntries] = React.useState<AuditEntryDto[]>([]);
  const [members, setMembers] = React.useState<WorkspaceMember[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<AlertState | null>(null);
  const [mutationAlert, setMutationAlert] = React.useState<AlertState | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = React.useState<WorkItemStatus | null>(null);

  const loadDetail = React.useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setMutationAlert(null);
    try {
      const [detailRes, membersRes] = await Promise.all([
        getWorkItemDetail(activeWorkspace.id, workItemId),
        listWorkspaceMembers(activeWorkspace.id).catch(() => null),
      ]);
      setWorkItem(detailRes.data.workItem);
      setApprovals(detailRes.data.approvals);
      setAttachments(detailRes.data.attachments);
      setAuditEntries(detailRes.data.auditEntries);
      if (membersRes !== null) {
        setMembers(membersRes.data.members);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLoadError({
          variant: 'error',
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setLoadError({
          variant: 'error',
          title: 'Unable to Load Work Item',
          detail: 'Could not load work item details. Please try again.',
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspace.id, workItemId]);

  React.useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const memberNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) {
      map.set(member.userId, member.displayName);
    }
    return map;
  }, [members]);

  async function handleStatusTransition(nextStatus: WorkItemStatus) {
    if (workItem === null) {
      return;
    }

    setPendingStatus(nextStatus);
    setMutationAlert(null);
    setStatusMessage(null);

    try {
      const res = await updateWorkItem(activeWorkspace.id, workItem.id, {
        status: nextStatus,
        version: workItem.version,
      });
      setWorkItem(res.data.workItem);
      setAuditEntries((prev) => [
        res.data.auditEntry,
        ...prev.filter((entry) => entry.id !== res.data.auditEntry.id),
      ]);
      setStatusMessage(
        `Status updated to ${WORK_ITEM_STATUS_META[res.data.workItem.status].label} (v${res.data.workItem.version}).`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        const isConflict = err.status === 409 && err.code === 'VERSION_CONFLICT';
        setMutationAlert({
          variant: isConflict ? 'warning' : 'error',
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
          isVersionConflict: isConflict,
        });
      } else {
        setMutationAlert({
          variant: 'error',
          title: 'Status Update Failed',
          detail: 'Could not update work item status. Please try again.',
        });
      }
    } finally {
      setPendingStatus(null);
    }
  }

  function handleApprovalUpdated(result: ApprovalActionResponse) {
    setWorkItem(result.workItem);
    setApprovals((prev) => [
      result.approval,
      ...prev.filter((approval) => approval.id !== result.approval.id),
    ]);
    setAuditEntries((prev) => [
      result.auditEntry,
      ...prev.filter((entry) => entry.id !== result.auditEntry.id),
    ]);
    setStatusMessage(
      result.approval.status === 'pending'
        ? `Submitted for approval (v${result.workItem.version}).`
        : `Approval recorded: ${APPROVAL_STATUS_META[result.approval.status].label}. Work Item status is now ${WORK_ITEM_STATUS_META[result.workItem.status].label} (v${result.workItem.version}).`,
    );
  }

  function handleCommentCreated(result: CreateCommentResponse) {
    setAuditEntries((prev) => [
      result.auditEntry,
      ...prev.filter((entry) => entry.id !== result.auditEntry.id),
    ]);
    setStatusMessage('Comment posted.');
  }

  function handleAttachmentUploaded(result: CreateAttachmentResponse) {
    setAttachments((prev) => [
      result.attachment,
      ...prev.filter((attachment) => attachment.id !== result.attachment.id),
    ]);
    setAuditEntries((prev) => [
      result.auditEntry,
      ...prev.filter((entry) => entry.id !== result.auditEntry.id),
    ]);
    setStatusMessage(`Uploaded "${result.attachment.fileName}".`);
  }

  const queueHref = `/w/${encodeURIComponent(activeWorkspace.slug)}/work-items`;

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      >
        <span>Loading work item...</span>
        <div aria-hidden="true" className="animate-pulse space-y-3">
          <div className="h-6 w-1/2 rounded bg-slate-200" />
          <div className="h-4 w-2/3 rounded bg-slate-200" />
          <div className="h-20 w-full rounded bg-slate-100" />
        </div>
      </div>
    );
  }

  if (loadError !== null || workItem === null) {
    return (
      <div className="space-y-4">
        <a
          href={queueHref}
          className={`inline-block rounded text-sm font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
        >
          ← Back to Work Items
        </a>
        <Alert
          variant="error"
          title={loadError?.title ?? 'Unable to Load Work Item'}
          requestId={loadError?.requestId}
        >
          {loadError?.detail ?? 'Work item could not be found.'}
        </Alert>
        <div>
          <Button variant="secondary" size="sm" onClick={() => void loadDetail()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const kindMeta = WORK_ITEM_KIND_META[workItem.kind];
  const statusMeta = WORK_ITEM_STATUS_META[workItem.status];
  const priorityMeta = WORK_ITEM_PRIORITY_META[workItem.priority];
  const allowedNextStatuses = getAllowedStatusTransitions(workItem.kind, workItem.status);
  const canMutateWorkItem =
    activeWorkspace.role !== 'member' ||
    user.id === workItem.requesterId ||
    user.id === workItem.assigneeId;
  const requesterLabel = memberNameById.get(workItem.requesterId) ?? workItem.requesterId;
  const assigneeLabel =
    workItem.assigneeId !== null
      ? (memberNameById.get(workItem.assigneeId) ?? workItem.assigneeId)
      : 'Unassigned';

  return (
    <div className="space-y-6">
      <div>
        <a
          href={queueHref}
          className={`inline-block rounded text-sm font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
        >
          ← Back to Work Items
        </a>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {workItem.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant={kindMeta.variant}>{kindMeta.label}</Badge>
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
              <Badge variant={priorityMeta.variant}>{priorityMeta.label}</Badge>
              <span className="font-mono text-xs text-slate-500">v{workItem.version}</span>
            </div>
          </div>
        </div>
      </div>

      {statusMessage !== null ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900"
        >
          {statusMessage}
        </div>
      ) : null}

      {mutationAlert !== null ? (
        <Alert
          variant={mutationAlert.variant}
          title={mutationAlert.title}
          requestId={mutationAlert.requestId}
        >
          <p>{mutationAlert.detail}</p>
          {mutationAlert.isVersionConflict ? (
            <div className="mt-3">
              <Button variant="secondary" size="sm" onClick={() => void loadDetail()}>
                Reload latest state
              </Button>
            </div>
          ) : null}
        </Alert>
      ) : null}

      <section
        aria-labelledby="work-item-details-heading"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h2 id="work-item-details-heading" className="text-base font-semibold text-slate-900">
          Details
        </h2>
        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
          {workItem.description.trim().length > 0
            ? workItem.description
            : 'No description provided.'}
        </p>

        <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Requester
            </dt>
            <dd className="mt-1 text-slate-900">{requesterLabel}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Assignee</dt>
            <dd className="mt-1 text-slate-900">{assigneeLabel}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Due date</dt>
            <dd className="mt-1 text-slate-900">
              {workItem.dueAt !== null ? formatDateTime(workItem.dueAt) : 'None'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Created</dt>
            <dd className="mt-1 font-mono text-xs text-slate-700">
              {formatDateTime(workItem.createdAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Updated</dt>
            <dd className="mt-1 font-mono text-xs text-slate-700">
              {formatDateTime(workItem.updatedAt)}
            </dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="status-transitions-heading"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h2 id="status-transitions-heading" className="text-base font-semibold text-slate-900">
          Status Transitions
        </h2>
        {allowedNextStatuses.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            No further status transitions are available from{' '}
            <span className="font-medium">{statusMeta.label}</span>.
          </p>
        ) : !canMutateWorkItem ? (
          <p className="mt-2 text-sm text-slate-600">
            Only workspace Owners, Admins, the requester, or the assignee can update this work
            item&apos;s status.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-3">
            {allowedNextStatuses.map((nextStatus) => {
              const btnMeta = STATUS_TRANSITION_BUTTONS[nextStatus];
              const label = btnMeta?.label ?? WORK_ITEM_STATUS_META[nextStatus].label;
              const variant = btnMeta?.variant ?? 'secondary';
              const isCurrentPending = pendingStatus === nextStatus;

              return (
                <Button
                  key={nextStatus}
                  variant={variant}
                  size="sm"
                  isLoading={isCurrentPending}
                  disabled={pendingStatus !== null && !isCurrentPending}
                  onClick={() => void handleStatusTransition(nextStatus)}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        )}
      </section>

      <ApprovalPanel
        workItem={workItem}
        approvals={approvals}
        members={members}
        currentUserId={user.id}
        currentUserRole={activeWorkspace.role}
        onUpdated={handleApprovalUpdated}
        onReloadRequested={() => void loadDetail()}
      />

      <CommentsPanel
        workspaceId={activeWorkspace.id}
        workItemId={workItem.id}
        members={members}
        onCreated={handleCommentCreated}
      />

      <AttachmentsPanel
        workspaceId={activeWorkspace.id}
        workItemId={workItem.id}
        attachments={attachments}
        members={members}
        onUploaded={handleAttachmentUploaded}
      />

      <section
        aria-labelledby="audit-timeline-heading"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h2 id="audit-timeline-heading" className="text-base font-semibold text-slate-900">
          Audit History
        </h2>
        {auditEntries.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">No audit entries recorded yet.</p>
        ) : (
          <ol className="mt-4 divide-y divide-slate-200">
            {auditEntries.map((entry) => {
              const actorName = memberNameById.get(entry.actorUserId) ?? entry.actorUserId;
              return (
                <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900">
                      {formatAuditSummary(entry)}
                    </p>
                    <time dateTime={entry.createdAt} className="font-mono text-xs text-slate-500">
                      {formatDateTime(entry.createdAt)}
                    </time>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">Actor: {actorName}</p>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
