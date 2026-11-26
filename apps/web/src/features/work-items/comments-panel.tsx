'use client';

import * as React from 'react';
import type { Comment, CreateCommentResponse, WorkspaceMember } from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { ApiClientError, createComment, listComments } from '../../lib/api-client.js';
import { createMemberNameIndex, formatDateTime } from './work-item-meta.js';

export interface CommentsPanelProps {
  workspaceId: string;
  workItemId: string;
  members: readonly WorkspaceMember[];
  onCreated: (result: CreateCommentResponse) => void;
}

interface PanelErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

const COMMENTS_PAGE_LIMIT = 50;

const COMMENT_BODY_CLASSES =
  'mt-1 block w-full rounded border bg-white px-3 py-2 text-sm text-slate-900';

export function CommentsPanel({ workspaceId, workItemId, members, onCreated }: CommentsPanelProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const [comments, setComments] = React.useState<Comment[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [loadError, setLoadError] = React.useState<PanelErrorState | null>(null);
  const [body, setBody] = React.useState('');
  const [bodyError, setBodyError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<PanelErrorState | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const memberNameById = React.useMemo(() => createMemberNameIndex(members), [members]);

  const loadPage = React.useCallback(
    async (cursor?: string) => {
      const isFirstPage = cursor === undefined;
      if (isFirstPage) {
        setIsLoading(true);
      } else {
        setIsLoadingMore(true);
      }
      setLoadError(null);

      try {
        const res = await listComments(workspaceId, workItemId, {
          cursor,
          limit: COMMENTS_PAGE_LIMIT,
        });
        setComments((prev) => {
          const base = isFirstPage ? [] : prev;
          const seen = new Set(base.map((comment) => comment.id));
          return [...base, ...res.data.items.filter((comment) => !seen.has(comment.id))];
        });
        setNextCursor(res.data.nextCursor);
      } catch (err) {
        setLoadError(
          err instanceof ApiClientError
            ? { title: err.title, detail: err.detail, requestId: err.requestId }
            : {
                title: 'Unable to Load Comments',
                detail: 'Could not load comments for this Work Item. Please try again.',
              },
        );
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [workspaceId, workItemId],
  );

  React.useEffect(() => {
    void loadPage();
  }, [loadPage]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = body.trim();
    if (trimmed.length === 0) {
      setBodyError('Enter a comment before posting.');
      textareaRef.current?.focus();
      return;
    }

    setBodyError(null);
    setSubmitError(null);
    setIsSubmitting(true);

    try {
      const res = await createComment(workspaceId, workItemId, { body: trimmed });
      setComments((prev) => [...prev, res.data.comment]);
      setBody('');
      onCreated(res.data);
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError
          ? { title: err.title, detail: err.detail, requestId: err.requestId }
          : { title: 'Comment Failed', detail: 'Could not post this comment. Please try again.' },
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="comments-heading"
      aria-busy={isLoading || isLoadingMore ? 'true' : undefined}
      className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
    >
      <h2 id="comments-heading" className="text-base font-semibold text-slate-900">
        Comments
      </h2>

      {isLoading ? (
        <p className="mt-2 text-sm text-slate-600">Loading comments...</p>
      ) : loadError !== null ? (
        <div className="mt-3 space-y-3">
          <Alert variant="error" title={loadError.title} requestId={loadError.requestId}>
            {loadError.detail}
          </Alert>
          <Button variant="secondary" size="sm" onClick={() => void loadPage()}>
            Retry
          </Button>
        </div>
      ) : comments.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">No comments yet.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {comments.map((comment) => (
            <li
              key={comment.id}
              className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-slate-900">
                  {memberNameById.get(comment.authorId) ?? comment.authorId}
                </p>
                <time dateTime={comment.createdAt} className="font-mono text-xs text-slate-500">
                  {formatDateTime(comment.createdAt)}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{comment.body}</p>
            </li>
          ))}
        </ol>
      )}

      {nextCursor !== null && !isLoading ? (
        <div className="mt-3">
          <Button
            variant="secondary"
            size="sm"
            isLoading={isLoadingMore}
            onClick={() => void loadPage(nextCursor)}
          >
            Load more
          </Button>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-6 space-y-2 border-t border-slate-200 pt-4">
        <label htmlFor="comment-body" className="block text-xs font-medium text-slate-700">
          Add a comment
        </label>
        <textarea
          id="comment-body"
          ref={textareaRef}
          rows={3}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setBodyError(null);
          }}
          aria-invalid={bodyError !== null ? 'true' : undefined}
          aria-describedby={bodyError !== null ? 'comment-body-error' : undefined}
          className={[
            COMMENT_BODY_CLASSES,
            bodyError !== null ? 'border-red-700' : 'border-slate-300',
            FOCUS_RING_CLASSES,
          ].join(' ')}
        />
        {bodyError !== null ? (
          <p id="comment-body-error" className="text-xs font-medium text-red-700">
            {bodyError}
          </p>
        ) : null}
        <Button type="submit" size="sm" isLoading={isSubmitting}>
          Post Comment
        </Button>
      </form>

      {submitError !== null ? (
        <div className="mt-3">
          <Alert variant="error" title={submitError.title} requestId={submitError.requestId}>
            {submitError.detail}
          </Alert>
        </div>
      ) : null}
    </section>
  );
}
