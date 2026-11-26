'use client';

import * as React from 'react';
import type {
  Approval,
  ApprovalActionResponse,
  ApprovalDecision,
  WorkItem,
  WorkspaceMember,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import { Alert, Badge, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { ApiClientError, decideApproval, submitApproval } from '../../lib/api-client.js';
import { APPROVAL_STATUS_META, formatDateTime } from './work-item-meta.js';

export interface ApprovalPanelProps {
  workItem: WorkItem;
  approvals: readonly Approval[];
  members: readonly WorkspaceMember[];
  currentUserId: string;
  currentUserRole: WorkspaceRole;
  onUpdated: (result: ApprovalActionResponse) => void;
  onReloadRequested: () => void;
}

interface PanelAlertState {
  variant: 'error' | 'warning';
  title: string;
  detail: string;
  requestId?: string | undefined;
  canReload: boolean;
}

const APPROVER_SELECT_CLASSES = [
  'h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm',
  FOCUS_RING_CLASSES,
].join(' ');

const RATIONALE_BASE_CLASSES =
  'mt-1 block w-full rounded border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400';

export function ApprovalPanel({
  workItem,
  approvals,
  members,
  currentUserId,
  currentUserRole,
  onUpdated,
  onReloadRequested,
}: ApprovalPanelProps) {
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const rationaleRef = React.useRef<HTMLTextAreaElement>(null);

  const [approverId, setApproverId] = React.useState('');
  const [rationale, setRationale] = React.useState('');
  const [rationaleError, setRationaleError] = React.useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = React.useState<ApprovalDecision | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [alert, setAlert] = React.useState<PanelAlertState | null>(null);

  const memberNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) {
      map.set(member.userId, member.displayName);
    }
    return map;
  }, [members]);

  const pendingApproval = approvals.find((approval) => approval.status === 'pending');
  const latestDecision = approvals.find((approval) => approval.status !== 'pending');
  const canRequestApproval = workItem.status === 'open' || workItem.status === 'in_progress';
  const isRequester = workItem.requesterId === currentUserId;
  const canDecide =
    !isRequester && (currentUserRole !== 'member' || pendingApproval?.approverId === currentUserId);
  const isBusy = isSubmitting || pendingDecision !== null;
  const hasPendingApproval = pendingApproval !== undefined;
  const showDecisionHistory = !hasPendingApproval && latestDecision !== undefined;
  const showNoApprovalState = !hasPendingApproval && latestDecision === undefined;
  const approverCandidates = members.filter((member) => member.userId !== workItem.requesterId);

  function describeApprover(approval: Approval): string {
    if (approval.approverId === null) {
      return 'Any Owner or Admin';
    }
    return memberNameById.get(approval.approverId) ?? approval.approverId;
  }

  function handleError(err: unknown, fallbackTitle: string, fallbackDetail: string) {
    if (err instanceof ApiClientError) {
      const isConflict =
        err.status === 409 &&
        (err.code === 'VERSION_CONFLICT' || err.code === 'APPROVAL_ALREADY_DECIDED');
      const isForbidden =
        err.status === 403 &&
        (err.code === 'SELF_APPROVAL_FORBIDDEN' || err.code === 'INSUFFICIENT_ROLE');
      setAlert({
        variant: isConflict ? 'warning' : 'error',
        title: err.title,
        detail: err.detail,
        requestId: err.requestId,
        canReload: isConflict || isForbidden,
      });
      return;
    }

    setAlert({
      variant: 'error',
      title: fallbackTitle,
      detail: fallbackDetail,
      canReload: false,
    });
  }

  async function handleRequestApproval() {
    setIsSubmitting(true);
    setAlert(null);

    try {
      const res = await submitApproval(workItem.workspaceId, workItem.id, {
        approverId: approverId === '' ? null : approverId,
        version: workItem.version,
      });
      onUpdated(res.data);
      headingRef.current?.focus();
    } catch (err) {
      handleError(
        err,
        'Approval Request Failed',
        'Could not submit this Work Item for approval. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDecision(decision: ApprovalDecision) {
    const trimmedRationale = rationale.trim();
    if (decision !== 'approved' && trimmedRationale.length === 0) {
      setRationaleError('Rationale is required when requesting changes or rejecting.');
      rationaleRef.current?.focus();
      return;
    }

    setRationaleError(null);
    setPendingDecision(decision);
    setAlert(null);

    try {
      const res = await decideApproval(workItem.workspaceId, workItem.id, {
        decision,
        rationale: trimmedRationale.length > 0 ? trimmedRationale : undefined,
        version: workItem.version,
      });
      setRationale('');
      onUpdated(res.data);
      headingRef.current?.focus();
    } catch (err) {
      handleError(
        err,
        'Approval Decision Failed',
        'Could not record this decision. Please try again.',
      );
    } finally {
      setPendingDecision(null);
    }
  }

  function handleReload() {
    setAlert(null);
    setRationale('');
    setRationaleError(null);
    onReloadRequested();
  }

  const decisionButtonDisabled = (decision: ApprovalDecision): boolean =>
    isRequester || (isBusy && pendingDecision !== decision);

  return (
    <section
      aria-labelledby="approval-heading"
      aria-busy={isBusy ? 'true' : undefined}
      className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
    >
      <h2
        id="approval-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold text-slate-900"
      >
        Approval
      </h2>

      {alert !== null ? (
        <div className="mt-3">
          <Alert variant={alert.variant} title={alert.title} requestId={alert.requestId}>
            <p>{alert.detail}</p>
            {alert.canReload ? (
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={handleReload}>
                  Reload latest state
                </Button>
              </div>
            ) : null}
          </Alert>
        </div>
      ) : null}

      {canRequestApproval && !hasPendingApproval ? (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-slate-600">No active approval request</p>
          <div>
            <label
              htmlFor="approval-approver"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Approver
            </label>
            <select
              id="approval-approver"
              value={approverId}
              onChange={(e) => setApproverId(e.target.value)}
              className={APPROVER_SELECT_CLASSES}
            >
              <option value="">Any Owner or Admin</option>
              {approverCandidates.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </div>
          <Button
            size="sm"
            isLoading={isSubmitting}
            disabled={isBusy && !isSubmitting}
            onClick={() => void handleRequestApproval()}
          >
            Request Approval
          </Button>
        </div>
      ) : null}

      {hasPendingApproval ? (
        <div className="mt-3 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={APPROVAL_STATUS_META.pending.variant}>
              {APPROVAL_STATUS_META.pending.label}
            </Badge>
            <p className="text-sm text-slate-600">
              Requested by{' '}
              {memberNameById.get(pendingApproval.requestedByUserId) ??
                pendingApproval.requestedByUserId}
              . Approver: {describeApprover(pendingApproval)}.
            </p>
          </div>

          {isRequester ? (
            <p id="approval-self-note" className="text-sm font-medium text-slate-900">
              Requesters cannot approve their own work item.
            </p>
          ) : null}

          {canDecide ? (
            <div>
              <label
                htmlFor="approval-rationale"
                className="block text-xs font-medium text-slate-700"
              >
                Rationale
              </label>
              <textarea
                id="approval-rationale"
                ref={rationaleRef}
                rows={3}
                value={rationale}
                onChange={(e) => {
                  setRationale(e.target.value);
                  setRationaleError(null);
                }}
                aria-invalid={rationaleError !== null ? 'true' : undefined}
                aria-describedby={
                  rationaleError !== null
                    ? 'approval-rationale-help approval-rationale-error'
                    : 'approval-rationale-help'
                }
                placeholder="Explain your decision (required for Request Changes and Reject)."
                className={[
                  RATIONALE_BASE_CLASSES,
                  rationaleError !== null ? 'border-red-700' : 'border-slate-300',
                  FOCUS_RING_CLASSES,
                ].join(' ')}
              />
              <p id="approval-rationale-help" className="mt-1 text-xs text-slate-600">
                Required when requesting changes or rejecting.
              </p>
              {rationaleError !== null ? (
                <p id="approval-rationale-error" className="mt-1 text-xs font-medium text-red-700">
                  {rationaleError}
                </p>
              ) : null}
            </div>
          ) : null}

          {canDecide || isRequester ? (
            <div className="flex flex-wrap gap-3">
              <Button
                size="sm"
                isLoading={pendingDecision === 'approved'}
                disabled={decisionButtonDisabled('approved')}
                onClick={() => void handleDecision('approved')}
              >
                Approve
              </Button>
              <Button
                variant="secondary"
                size="sm"
                isLoading={pendingDecision === 'changes_requested'}
                disabled={decisionButtonDisabled('changes_requested')}
                onClick={() => void handleDecision('changes_requested')}
              >
                Request Changes
              </Button>
              <Button
                variant="danger"
                size="sm"
                isLoading={pendingDecision === 'rejected'}
                disabled={decisionButtonDisabled('rejected')}
                onClick={() => void handleDecision('rejected')}
              >
                Reject
              </Button>
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              Only workspace Owners, Admins, or the designated approver can decide this approval.
            </p>
          )}
        </div>
      ) : null}

      {showDecisionHistory ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={APPROVAL_STATUS_META[latestDecision.status].variant}>
              {APPROVAL_STATUS_META[latestDecision.status].label}
            </Badge>
            {latestDecision.decidedAt !== null ? (
              <time
                dateTime={latestDecision.decidedAt}
                className="font-mono text-xs text-slate-500"
              >
                {formatDateTime(latestDecision.decidedAt)}
              </time>
            ) : null}
          </div>
          <p className="text-sm text-slate-600">
            {latestDecision.decidedByUserId !== null
              ? `Decided by ${memberNameById.get(latestDecision.decidedByUserId) ?? latestDecision.decidedByUserId}.`
              : 'No decision recorded yet.'}
          </p>
          {latestDecision.rationale !== null && latestDecision.rationale.trim().length > 0 ? (
            <p className="whitespace-pre-wrap text-sm text-slate-700">
              Rationale: {latestDecision.rationale}
            </p>
          ) : null}
        </div>
      ) : null}

      {showNoApprovalState && !canRequestApproval ? (
        <p className="mt-3 text-sm text-slate-600">No active approval request</p>
      ) : null}
    </section>
  );
}
