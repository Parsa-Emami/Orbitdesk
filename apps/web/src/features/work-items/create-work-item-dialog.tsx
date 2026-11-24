'use client';

import * as React from 'react';
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_PRIORITIES,
  createWorkItemRequestSchema,
  type WorkItem,
  type WorkItemKind,
  type WorkItemPriority,
  type WorkspaceMember,
} from '@orbitdesk/contracts';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FOCUS_RING_CLASSES,
  FormField,
} from '@orbitdesk/ui';
import { ApiClientError, createWorkItem } from '../../lib/api-client.js';
import { WORK_ITEM_KIND_META, WORK_ITEM_PRIORITY_META } from './work-item-meta.js';

export interface CreateWorkItemDialogProps {
  workspaceId: string;
  workspaceName: string;
  members: readonly WorkspaceMember[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (workItem: WorkItem) => void;
  triggerLabel?: string | undefined;
}

interface DialogErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

const SELECT_CLASSES = [
  'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm',
  FOCUS_RING_CLASSES,
].join(' ');

export function CreateWorkItemDialog({
  workspaceId,
  workspaceName,
  members,
  open,
  onOpenChange,
  onCreated,
  triggerLabel = 'New Work Item',
}: CreateWorkItemDialogProps) {
  const [kind, setKind] = React.useState<WorkItemKind>('request');
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [priority, setPriority] = React.useState<WorkItemPriority>('medium');
  const [assigneeId, setAssigneeId] = React.useState('');
  const [dueAt, setDueAt] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [submitError, setSubmitError] = React.useState<DialogErrorState | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const titleRef = React.useRef<HTMLInputElement>(null);
  const dueAtRef = React.useRef<HTMLInputElement>(null);

  function resetForm() {
    setKind('request');
    setTitle('');
    setDescription('');
    setPriority('medium');
    setAssigneeId('');
    setDueAt('');
    setFieldErrors({});
    setSubmitError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setFieldErrors({});
      setSubmitError(null);
    }
    onOpenChange(nextOpen);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const trimmedDueAt = dueAt.trim();
    const payload = {
      kind,
      title,
      description,
      priority,
      assigneeId: assigneeId.length > 0 ? assigneeId : null,
      dueAt: trimmedDueAt.length > 0 ? `${trimmedDueAt}T23:59:59.000Z` : null,
    };

    const parsed = createWorkItemRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key.length > 0 && nextErrors[key] === undefined) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      if (nextErrors['title'] !== undefined) {
        titleRef.current?.focus();
      } else if (nextErrors['dueAt'] !== undefined) {
        dueAtRef.current?.focus();
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await createWorkItem(workspaceId, parsed.data);
      resetForm();
      onOpenChange(false);
      onCreated(res.data.workItem);
    } catch (err) {
      if (err instanceof ApiClientError) {
        const nextFieldErrors = err.getFieldErrorsMap();
        setFieldErrors(nextFieldErrors);
        setSubmitError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
        if (nextFieldErrors['title'] !== undefined) {
          titleRef.current?.focus();
        }
      } else {
        setSubmitError({
          title: 'Create Work Item Failed',
          detail: 'Unable to create work item. Please try again.',
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button>{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Work Item</DialogTitle>
          <DialogDescription>Create a Request or Task in {workspaceName}.</DialogDescription>
        </DialogHeader>

        {submitError !== null ? (
          <Alert variant="error" title={submitError.title} requestId={submitError.requestId}>
            {submitError.detail}
          </Alert>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="work-item-kind"
                className="mb-1 block text-sm font-medium text-slate-900"
              >
                Kind
              </label>
              <select
                id="work-item-kind"
                name="kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as WorkItemKind)}
                className={SELECT_CLASSES}
              >
                {WORK_ITEM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {WORK_ITEM_KIND_META[k].label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="work-item-priority"
                className="mb-1 block text-sm font-medium text-slate-900"
              >
                Priority
              </label>
              <select
                id="work-item-priority"
                name="priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkItemPriority)}
                className={SELECT_CLASSES}
              >
                {WORK_ITEM_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {WORK_ITEM_PRIORITY_META[p].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <FormField
            ref={titleRef}
            id="work-item-title"
            name="title"
            label="Title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Provision staging database access"
            error={fieldErrors['title']}
          />

          <div>
            <label
              htmlFor="work-item-description"
              className="mb-1 block text-sm font-medium text-slate-900"
            >
              Description
            </label>
            <textarea
              id="work-item-description"
              name="description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional context, acceptance criteria, or links..."
              aria-invalid={fieldErrors['description'] !== undefined ? 'true' : undefined}
              aria-describedby={
                fieldErrors['description'] !== undefined ? 'work-item-description-error' : undefined
              }
              className={[
                'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400',
                FOCUS_RING_CLASSES,
              ].join(' ')}
            />
            {fieldErrors['description'] !== undefined ? (
              <p id="work-item-description-error" className="mt-1 text-xs font-medium text-red-700">
                {fieldErrors['description']}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="work-item-assignee"
                className="mb-1 block text-sm font-medium text-slate-900"
              >
                Assignee
              </label>
              <select
                id="work-item-assignee"
                name="assigneeId"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className={SELECT_CLASSES}
              >
                <option value="">Unassigned</option>
                {members.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.displayName} ({member.email})
                  </option>
                ))}
              </select>
            </div>

            <FormField
              ref={dueAtRef}
              id="work-item-due-at"
              name="dueAt"
              label="Due date"
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              error={fieldErrors['dueAt']}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => handleOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              Create Work Item
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
