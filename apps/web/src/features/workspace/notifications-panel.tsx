'use client';

import * as React from 'react';
import type { NotificationDto } from '@orbitdesk/contracts';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FOCUS_RING_CLASSES,
} from '@orbitdesk/ui';
import {
  ApiClientError,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../lib/api-client.js';

export interface NotificationsPanelProps {
  workspaceId: string;
  workspaceSlug: string;
}

interface PanelErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

function toPanelError(
  err: unknown,
  fallbackTitle: string,
  fallbackDetail: string,
): PanelErrorState {
  if (err instanceof ApiClientError) {
    return {
      title: err.title,
      detail: err.detail,
      requestId: err.requestId,
    };
  }
  return {
    title: fallbackTitle,
    detail: fallbackDetail,
  };
}

export function NotificationsPanel({ workspaceId, workspaceSlug }: NotificationsPanelProps) {
  const [open, setOpen] = React.useState(false);
  const [items, setItems] = React.useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [markingIds, setMarkingIds] = React.useState<Set<string>>(() => new Set());
  const [error, setError] = React.useState<PanelErrorState | null>(null);
  const [statusMessage, setStatusMessage] = React.useState('');

  const activeWorkspaceIdRef = React.useRef(workspaceId);
  activeWorkspaceIdRef.current = workspaceId;
  const fetchSeqRef = React.useRef(0);

  const loadNotifications = React.useCallback(async (targetWorkspaceId: string) => {
    const seq = ++fetchSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const res = await listNotifications(targetWorkspaceId, { limit: 20 });
      if (activeWorkspaceIdRef.current !== targetWorkspaceId || fetchSeqRef.current !== seq) {
        return;
      }
      setItems(res.data.items);
      setUnreadCount(res.data.unreadCount);
      setNextCursor(res.data.nextCursor);
    } catch (err) {
      if (activeWorkspaceIdRef.current !== targetWorkspaceId || fetchSeqRef.current !== seq) {
        return;
      }
      setError(
        toPanelError(
          err,
          'Unable to Load Notifications',
          'Could not load notifications. Please try again.',
        ),
      );
    } finally {
      if (activeWorkspaceIdRef.current === targetWorkspaceId && fetchSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    setItems([]);
    setUnreadCount(0);
    setNextCursor(null);
    setError(null);
    setStatusMessage('');
    setMarkingIds(new Set());
    void loadNotifications(workspaceId);
  }, [workspaceId, loadNotifications]);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      void loadNotifications(workspaceId);
    }
  }

  async function handleMarkRead(notificationId: string) {
    setMarkingIds((prev) => {
      const next = new Set(prev);
      next.add(notificationId);
      return next;
    });
    setError(null);
    try {
      const res = await markNotificationRead(workspaceId, notificationId);
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      setItems((prev) =>
        prev.map((item) => (item.id === notificationId ? res.data.notification : item)),
      );
      setUnreadCount(res.data.unreadCount);
      setStatusMessage('Notification marked as read.');
    } catch (err) {
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      setError(
        toPanelError(
          err,
          'Unable to Mark Notification Read',
          'Could not mark notification as read. Please try again.',
        ),
      );
    } finally {
      setMarkingIds((prev) => {
        const next = new Set(prev);
        next.delete(notificationId);
        return next;
      });
    }
  }

  async function handleMarkAllRead() {
    setIsMarkingAll(true);
    setError(null);
    try {
      const res = await markAllNotificationsRead(workspaceId);
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      const readTimestamp = new Date().toISOString();
      setItems((prev) =>
        prev.map((item) => (item.readAt === null ? { ...item, readAt: readTimestamp } : item)),
      );
      setUnreadCount(res.data.unreadCount);
      setStatusMessage(
        `Marked ${res.data.markedCount} notification${res.data.markedCount === 1 ? '' : 's'} as read.`,
      );
    } catch (err) {
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      setError(
        toPanelError(
          err,
          'Unable to Mark All Read',
          'Could not mark all notifications as read. Please try again.',
        ),
      );
    } finally {
      setIsMarkingAll(false);
    }
  }

  async function handleLoadMore() {
    if (nextCursor === null) {
      return;
    }
    setIsLoadingMore(true);
    setError(null);
    try {
      const res = await listNotifications(workspaceId, { cursor: nextCursor, limit: 20 });
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      setItems((prev) => [...prev, ...res.data.items]);
      setUnreadCount(res.data.unreadCount);
      setNextCursor(res.data.nextCursor);
    } catch (err) {
      if (activeWorkspaceIdRef.current !== workspaceId) {
        return;
      }
      setError(
        toPanelError(
          err,
          'Unable to Load More Notifications',
          'Could not load more notifications. Please try again.',
        ),
      );
    } finally {
      setIsLoadingMore(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        >
          <svg
            aria-hidden="true"
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
            />
          </svg>
          <span>Notifications</span>
          {unreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-xs font-semibold text-white"
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          ) : null}
        </Button>
      </DialogTrigger>

      <DialogContent closeLabel="Close notifications" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Notifications</DialogTitle>
          <DialogDescription>{unreadCount} unread</DialogDescription>
        </DialogHeader>

        <div className="mt-3 flex items-center justify-end">
          <Button
            variant="secondary"
            size="sm"
            disabled={unreadCount === 0 || isLoading}
            isLoading={isMarkingAll}
            onClick={() => void handleMarkAllRead()}
          >
            Mark all as read
          </Button>
        </div>

        <div role="status" aria-live="polite" className="sr-only">
          {statusMessage}
        </div>

        {error !== null ? (
          <div className="mt-4 space-y-3">
            <Alert variant="error" title={error.title} requestId={error.requestId}>
              {error.detail}
            </Alert>
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadNotifications(workspaceId)}
              >
                Retry
              </Button>
            </div>
          </div>
        ) : null}

        {isLoading && items.length === 0 ? (
          <div role="status" aria-live="polite" className="py-6 text-center text-sm text-slate-600">
            Loading notifications...
          </div>
        ) : null}

        {!isLoading && error === null && items.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-600">
            No notifications in this workspace yet.
          </p>
        ) : null}

        {items.length > 0 ? (
          <ul className="mt-4 max-h-96 space-y-3 overflow-y-auto pr-1">
            {items.map((item) => {
              const isUnread = item.readAt === null;
              return (
                <li key={item.id} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900">{item.title}</p>
                    <Badge variant={isUnread ? 'info' : 'neutral'}>
                      {isUnread ? 'Unread' : 'Read'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{item.body}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <time dateTime={item.createdAt} className="text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleString()}
                    </time>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.workItemId !== null ? (
                        <a
                          href={`/w/${encodeURIComponent(workspaceSlug)}/work-items/${encodeURIComponent(item.workItemId)}`}
                          onClick={() => setOpen(false)}
                          className={`rounded text-xs font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
                        >
                          View work item
                        </a>
                      ) : null}
                      {isUnread ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          isLoading={markingIds.has(item.id)}
                          onClick={() => void handleMarkRead(item.id)}
                        >
                          Mark as read
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {nextCursor !== null ? (
          <div className="mt-4 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              isLoading={isLoadingMore}
              onClick={() => void handleLoadMore()}
            >
              Load more
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
