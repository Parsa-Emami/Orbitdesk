'use client';

import * as React from 'react';
import { usePathname, useSearchParams } from 'next/navigation.js';
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_STATUSES,
  type ListWorkItemsQuery,
  type WorkItem,
  type WorkItemKind,
  type WorkItemStatus,
  type WorkspaceMember,
} from '@orbitdesk/contracts';
import { Alert, Badge, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { ApiClientError, listWorkItems, listWorkspaceMembers } from '../../lib/api-client.js';
import { useWorkspaceContext } from '../workspace/workspace-context.js';
import { CreateWorkItemDialog } from './create-work-item-dialog.js';
import {
  WORK_ITEM_KIND_META,
  WORK_ITEM_PRIORITY_META,
  WORK_ITEM_STATUS_META,
  formatDateTime,
} from './work-item-meta.js';

interface PageErrorState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

const FILTER_SELECT_CLASSES = [
  'h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm',
  FOCUS_RING_CLASSES,
].join(' ');

const SEARCH_INPUT_CLASSES = [
  'h-9 w-64 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm',
  'placeholder:text-slate-400',
  FOCUS_RING_CLASSES,
].join(' ');

const SEARCH_DEBOUNCE_MS = 300;

export function WorkItemQueue() {
  const { activeWorkspace } = useWorkspaceContext();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const initialQuery = (searchParams?.get('q') ?? '').trim();

  const [items, setItems] = React.useState<WorkItem[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [members, setMembers] = React.useState<WorkspaceMember[]>([]);
  const [kindFilter, setKindFilter] = React.useState<'' | WorkItemKind>('');
  const [statusFilter, setStatusFilter] = React.useState<'' | WorkItemStatus>('');
  const [searchInput, setSearchInput] = React.useState(initialQuery);
  const [appliedQuery, setAppliedQuery] = React.useState(initialQuery);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [pageError, setPageError] = React.useState<PageErrorState | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);

  const loadQueue = React.useCallback(
    async (cursor?: string) => {
      const isFirstPage = cursor === undefined;
      if (isFirstPage) {
        setIsLoading(true);
        setNextCursor(null);
      } else {
        setIsLoadingMore(true);
      }
      setPageError(null);
      try {
        const query: ListWorkItemsQuery = {};
        if (kindFilter !== '') {
          query.kind = kindFilter;
        }
        if (statusFilter !== '') {
          query.status = statusFilter;
        }
        if (appliedQuery !== '') {
          query.q = appliedQuery;
        }
        if (cursor !== undefined) {
          query.cursor = cursor;
        }

        const res = await listWorkItems(activeWorkspace.id, query);
        setItems((prev) => {
          const base = isFirstPage ? [] : prev;
          const seen = new Set(base.map((item) => item.id));
          return [...base, ...res.data.items.filter((item) => !seen.has(item.id))];
        });
        setNextCursor(res.data.nextCursor);
      } catch (err) {
        if (err instanceof ApiClientError) {
          setPageError({
            title: err.title,
            detail: err.detail,
            requestId: err.requestId,
          });
        } else {
          setPageError({
            title: 'Unable to Load Work Items',
            detail: 'Could not load work items for this workspace. Please try again.',
          });
        }
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [activeWorkspace.id, kindFilter, statusFilter, appliedQuery],
  );

  React.useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === appliedQuery) {
      return;
    }
    const timer = window.setTimeout(() => setAppliedQuery(trimmed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, appliedQuery]);

  React.useEffect(() => {
    const basePath = pathname ?? window.location.pathname;
    const nextUrl =
      appliedQuery === '' ? basePath : `${basePath}?q=${encodeURIComponent(appliedQuery)}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [appliedQuery, pathname]);

  React.useEffect(() => {
    let active = true;
    listWorkspaceMembers(activeWorkspace.id)
      .then((res) => {
        if (active) {
          setMembers(res.data.members);
        }
      })
      .catch(() => {
        if (active) {
          setMembers([]);
        }
      });

    return () => {
      active = false;
    };
  }, [activeWorkspace.id]);

  const memberNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) {
      map.set(member.userId, member.displayName);
    }
    return map;
  }, [members]);

  function handleCreated(workItem: WorkItem) {
    const matchesKind = kindFilter === '' || workItem.kind === kindFilter;
    const matchesStatus = statusFilter === '' || workItem.status === statusFilter;
    if (appliedQuery !== '') {
      // A new Work Item may not match the active search, so re-read the queue from the API.
      void loadQueue();
    } else if (matchesKind && matchesStatus) {
      setItems((prev) => [workItem, ...prev.filter((item) => item.id !== workItem.id)]);
    }
    setStatusMessage(`Created Work Item "${workItem.title}".`);
  }

  function handleClearFilters() {
    setKindFilter('');
    setStatusFilter('');
  }

  function handleClearSearch() {
    setSearchInput('');
    setAppliedQuery('');
  }

  const hasActiveFilters = kindFilter !== '' || statusFilter !== '';
  const hasActiveSearch = searchInput !== '' || appliedQuery !== '';
  const encodedSlug = encodeURIComponent(activeWorkspace.slug);

  return (
    <section
      aria-labelledby="work-items-heading"
      aria-busy={isLoading || isLoadingMore ? 'true' : undefined}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1
            id="work-items-heading"
            className="text-2xl font-semibold tracking-tight text-slate-900"
          >
            Work Items
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track requests and tasks across {activeWorkspace.name}.
          </p>
        </div>

        <CreateWorkItemDialog
          workspaceId={activeWorkspace.id}
          workspaceName={activeWorkspace.name}
          members={members}
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          onCreated={handleCreated}
        />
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

      <div className="flex flex-wrap items-end gap-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label
            htmlFor="work-item-search"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Search
          </label>
          <input
            id="work-item-search"
            type="search"
            name="q"
            autoComplete="off"
            placeholder="Search title or description"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={SEARCH_INPUT_CLASSES}
          />
        </div>

        <div>
          <label htmlFor="filter-kind" className="mb-1 block text-xs font-medium text-slate-700">
            Kind
          </label>
          <select
            id="filter-kind"
            aria-label="Filter by kind"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as '' | WorkItemKind)}
            className={FILTER_SELECT_CLASSES}
          >
            <option value="">All kinds</option>
            {WORK_ITEM_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {WORK_ITEM_KIND_META[kind].label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-status" className="mb-1 block text-xs font-medium text-slate-700">
            Status
          </label>
          <select
            id="filter-status"
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as '' | WorkItemStatus)}
            className={FILTER_SELECT_CLASSES}
          >
            <option value="">All statuses</option>
            {WORK_ITEM_STATUSES.map((status) => (
              <option key={status} value={status}>
                {WORK_ITEM_STATUS_META[status].label}
              </option>
            ))}
          </select>
        </div>

        {hasActiveSearch ? (
          <Button variant="secondary" size="sm" onClick={handleClearSearch}>
            Clear search
          </Button>
        ) : null}

        {hasActiveFilters ? (
          <Button variant="secondary" size="sm" onClick={handleClearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
        >
          <span className="sr-only">
            {appliedQuery !== '' ? 'Searching work items...' : 'Loading work items...'}
          </span>
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              aria-hidden="true"
              className="animate-pulse rounded-md border border-slate-100 bg-slate-50 p-4"
            >
              <div className="h-4 w-1/3 rounded bg-slate-200" />
              <div className="mt-2 h-3 w-1/2 rounded bg-slate-200" />
            </div>
          ))}
        </div>
      ) : pageError !== null ? (
        <div className="space-y-3">
          <Alert variant="error" title={pageError.title} requestId={pageError.requestId}>
            {pageError.detail}
          </Alert>
          <div>
            <Button variant="secondary" size="sm" onClick={() => void loadQueue()}>
              Retry
            </Button>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center shadow-sm">
          {appliedQuery !== '' ? (
            <>
              <p className="text-sm font-medium text-slate-900">
                No work items found matching your search query.
              </p>
              <div className="mt-4 flex justify-center gap-3">
                <Button variant="secondary" size="sm" onClick={handleClearSearch}>
                  Clear search
                </Button>
                <Button size="sm" onClick={() => setIsCreateOpen(true)}>
                  New Work Item
                </Button>
              </div>
            </>
          ) : hasActiveFilters ? (
            <>
              <p className="text-sm font-medium text-slate-900">
                No work items match this filter — Create a Request or Task
              </p>
              <div className="mt-4 flex justify-center gap-3">
                <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                  Clear filters
                </Button>
                <Button size="sm" onClick={() => setIsCreateOpen(true)}>
                  New Work Item
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-900">
                No work items in this workspace yet
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Create a Request or Task to start tracking work and approvals.
              </p>
              <div className="mt-4">
                <Button size="sm" onClick={() => setIsCreateOpen(true)}>
                  New Work Item
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            {items.map((item) => {
              const kindMeta = WORK_ITEM_KIND_META[item.kind];
              const statusMeta = WORK_ITEM_STATUS_META[item.status];
              const priorityMeta = WORK_ITEM_PRIORITY_META[item.priority];
              const assigneeLabel =
                item.assigneeId !== null
                  ? (memberNameById.get(item.assigneeId) ?? item.assigneeId)
                  : 'Unassigned';

              return (
                <li key={item.id} className="p-4 transition-colors hover:bg-slate-50">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <a
                        href={`/w/${encodedSlug}/work-items/${encodeURIComponent(item.id)}`}
                        className={`inline-block rounded text-base font-semibold text-slate-900 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
                      >
                        {item.title}
                      </a>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge variant={kindMeta.variant}>{kindMeta.label}</Badge>
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                        <Badge variant={priorityMeta.variant}>{priorityMeta.label}</Badge>
                      </div>
                    </div>

                    <div className="text-right text-xs text-slate-600">
                      <p>Assignee: {assigneeLabel}</p>
                      <p className="mt-1 font-mono text-slate-500">
                        v{item.version} · {formatDateTime(item.createdAt)}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {nextCursor !== null ? (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                isLoading={isLoadingMore}
                disabled={isLoadingMore}
                onClick={() => void loadQueue(nextCursor)}
              >
                Load more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
