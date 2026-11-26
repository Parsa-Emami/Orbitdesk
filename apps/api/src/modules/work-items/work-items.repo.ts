import type {
  Approval,
  ApprovalDecision,
  WorkItem,
  WorkItemKind,
  WorkItemPriority,
  WorkItemStatus,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { ApprovalRow, Database, WorkItemRow } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';

export interface InsertWorkItemInput {
  kind: WorkItemKind;
  title: string;
  description: string;
  priority: WorkItemPriority;
  requesterId: string;
  assigneeId: string | null;
  dueAt: Date | null;
}

export interface UpdateWorkItemValues {
  title: string;
  description: string;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  assigneeId: string | null;
  dueAt: Date | null;
}

export interface InsertApprovalInput {
  workItemId: string;
  requestedByUserId: string;
  approverId: string | null;
}

export interface DecideApprovalInput {
  decision: ApprovalDecision;
  decidedByUserId: string;
  rationale: string | null;
}

export interface ListWorkItemsFilters {
  kind?: WorkItemKind | undefined;
  status?: WorkItemStatus | undefined;
  assigneeId?: string | undefined;
  requesterId?: string | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface ListWorkItemsResult {
  items: WorkItem[];
  nextCursor: string | null;
}

export interface WorkItemsRepo {
  insert(
    workspaceId: string,
    input: InsertWorkItemInput,
    executor?: Kysely<Database>,
  ): Promise<WorkItem>;
  findById(
    workspaceId: string,
    workItemId: string,
    executor?: Kysely<Database>,
  ): Promise<WorkItem | undefined>;
  findByIdForUpdate(
    workspaceId: string,
    workItemId: string,
    executor: Kysely<Database>,
  ): Promise<WorkItem | undefined>;
  updateWithVersion(
    workspaceId: string,
    workItemId: string,
    expectedVersion: number,
    values: UpdateWorkItemValues,
    executor?: Kysely<Database>,
  ): Promise<WorkItem | undefined>;
  list(workspaceId: string, filters?: ListWorkItemsFilters): Promise<ListWorkItemsResult>;
  listApprovals(
    workspaceId: string,
    workItemId: string,
    executor?: Kysely<Database>,
  ): Promise<Approval[]>;
  insertApproval(
    workspaceId: string,
    input: InsertApprovalInput,
    executor?: Kysely<Database>,
  ): Promise<Approval>;
  decidePendingApproval(
    workspaceId: string,
    approvalId: string,
    input: DecideApprovalInput,
    executor?: Kysely<Database>,
  ): Promise<Approval | undefined>;
  listApproverCandidateIds(
    workspaceId: string,
    excludeUserId: string,
    executor?: Kysely<Database>,
  ): Promise<string[]>;
  isWorkspaceMember(
    workspaceId: string,
    userId: string,
    executor?: Kysely<Database>,
  ): Promise<boolean>;
}

type WorkItemPublicRow = Omit<WorkItemRow, 'search_vector'>;

const WORK_ITEM_PUBLIC_SELECT = [
  'id',
  'workspace_id',
  'kind',
  'status',
  'priority',
  'title',
  'description',
  'requester_id',
  'assignee_id',
  'due_at',
  'version',
  'created_at',
  'updated_at',
] as const;

const workItemCursorSchema = z.object({
  updatedAt: z.string().datetime(),
  id: z.string().uuid(),
  rank: z.number().finite().optional(),
});

function encodeCursor(updatedAt: string, id: string, rank?: number): string {
  const payload: { updatedAt: string; id: string; rank?: number } = {
    updatedAt,
    id,
  };
  if (rank !== undefined) {
    payload.rank = rank;
  }
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(rawCursor: string): {
  updatedAt: string;
  id: string;
  rank?: number | undefined;
} {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    return workItemCursorSchema.parse(JSON.parse(decoded));
  } catch {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      detail: 'Invalid pagination cursor.',
      errors: [{ field: 'cursor', message: 'Invalid pagination cursor.' }],
    });
  }
}

export function mapWorkItemRow(row: WorkItemPublicRow): WorkItem {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    status: row.status,
    priority: row.priority,
    title: row.title,
    description: row.description,
    requesterId: row.requester_id,
    assigneeId: row.assignee_id,
    dueAt: row.due_at !== null ? row.due_at.toISOString() : null,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapApprovalRow(row: ApprovalRow): Approval {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workItemId: row.work_item_id,
    status: row.status,
    requestedByUserId: row.requested_by_user_id,
    approverId: row.approver_id,
    decidedByUserId: row.decided_by_user_id,
    rationale: row.rationale,
    decidedAt: row.decided_at !== null ? row.decided_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Creates a strictly workspace-scoped repository for work_items (ADR-0005).
 */
export function createWorkItemsRepo(db: Kysely<Database>): WorkItemsRepo {
  return {
    async insert(
      workspaceId: string,
      input: InsertWorkItemInput,
      executor?: Kysely<Database>,
    ): Promise<WorkItem> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .insertInto('work_items')
        .values({
          workspace_id: workspaceId,
          kind: input.kind,
          status: 'open',
          priority: input.priority,
          title: input.title,
          description: input.description,
          requester_id: input.requesterId,
          assignee_id: input.assigneeId,
          due_at: input.dueAt,
          version: 1,
        })
        .returning(WORK_ITEM_PUBLIC_SELECT)
        .executeTakeFirstOrThrow();

      return mapWorkItemRow(row);
    },

    async findById(
      workspaceId: string,
      workItemId: string,
      executor?: Kysely<Database>,
    ): Promise<WorkItem | undefined> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .selectFrom('work_items')
        .select(WORK_ITEM_PUBLIC_SELECT)
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', workItemId)
        .executeTakeFirst();

      return row !== undefined ? mapWorkItemRow(row) : undefined;
    },

    async findByIdForUpdate(
      workspaceId: string,
      workItemId: string,
      executor: Kysely<Database>,
    ): Promise<WorkItem | undefined> {
      const row = await executor
        .selectFrom('work_items')
        .select(WORK_ITEM_PUBLIC_SELECT)
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', workItemId)
        .forUpdate()
        .executeTakeFirst();

      return row !== undefined ? mapWorkItemRow(row) : undefined;
    },

    async updateWithVersion(
      workspaceId: string,
      workItemId: string,
      expectedVersion: number,
      values: UpdateWorkItemValues,
      executor?: Kysely<Database>,
    ): Promise<WorkItem | undefined> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .updateTable('work_items')
        .set({
          title: values.title,
          description: values.description,
          status: values.status,
          priority: values.priority,
          assignee_id: values.assigneeId,
          due_at: values.dueAt,
          version: sql<number>`version + 1`,
          updated_at: sql<Date>`now()`,
        })
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', workItemId)
        .where('version', '=', expectedVersion)
        .returning(WORK_ITEM_PUBLIC_SELECT)
        .executeTakeFirst();

      return row !== undefined ? mapWorkItemRow(row) : undefined;
    },

    async list(
      workspaceId: string,
      filters: ListWorkItemsFilters = {},
    ): Promise<ListWorkItemsResult> {
      const limit = Math.min(Math.max(filters.limit ?? 25, 1), 100);
      const trimmedQ = filters.q?.trim();
      const searchQuery = trimmedQ !== undefined && trimmedQ.length > 0 ? trimmedQ : undefined;

      let query = db
        .selectFrom('work_items')
        .select(WORK_ITEM_PUBLIC_SELECT)
        .select(
          sql<string>`to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
            'cursor_ts',
          ),
        )
        .$if(searchQuery !== undefined, (qb) =>
          qb.select(
            sql<number>`ts_rank(search_vector, websearch_to_tsquery('english', ${searchQuery}))`.as(
              'search_rank',
            ),
          ),
        )
        .where('workspace_id', '=', workspaceId);

      if (filters.kind !== undefined) {
        query = query.where('kind', '=', filters.kind);
      }

      if (filters.status !== undefined) {
        query = query.where('status', '=', filters.status);
      }

      if (filters.assigneeId !== undefined) {
        query = query.where('assignee_id', '=', filters.assigneeId);
      }

      if (filters.requesterId !== undefined) {
        query = query.where('requester_id', '=', filters.requesterId);
      }

      if (searchQuery !== undefined) {
        query = query.where(
          sql<boolean>`search_vector @@ websearch_to_tsquery('english', ${searchQuery})`,
        );
      }

      if (filters.cursor !== undefined) {
        const cursor = decodeCursor(filters.cursor);
        if (searchQuery !== undefined) {
          if (cursor.rank === undefined) {
            throw new AppError({
              code: 'VALIDATION_ERROR',
              detail: 'Invalid pagination cursor.',
              errors: [{ field: 'cursor', message: 'Invalid pagination cursor.' }],
            });
          }
          query = query.where(
            sql<boolean>`(ts_rank(search_vector, websearch_to_tsquery('english', ${searchQuery})), updated_at, id) < (${cursor.rank}::real, ${cursor.updatedAt}::timestamptz, ${cursor.id}::uuid)`,
          );
        } else {
          if (cursor.rank !== undefined) {
            throw new AppError({
              code: 'VALIDATION_ERROR',
              detail: 'Invalid pagination cursor.',
              errors: [{ field: 'cursor', message: 'Invalid pagination cursor.' }],
            });
          }
          query = query.where(
            sql<boolean>`(updated_at, id) < (${cursor.updatedAt}::timestamptz, ${cursor.id}::uuid)`,
          );
        }
      }

      if (searchQuery !== undefined) {
        query = query
          .orderBy(
            sql`ts_rank(search_vector, websearch_to_tsquery('english', ${searchQuery}))`,
            'desc',
          )
          .orderBy('updated_at', 'desc')
          .orderBy('id', 'desc');
      } else {
        query = query.orderBy('updated_at', 'desc').orderBy('id', 'desc');
      }

      const rows = await query.limit(limit + 1).execute();

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map(mapWorkItemRow);
      const lastRow = pageRows.at(-1);

      return {
        items,
        nextCursor:
          hasMore && lastRow !== undefined
            ? encodeCursor(
                lastRow.cursor_ts,
                lastRow.id,
                searchQuery !== undefined && lastRow.search_rank !== undefined
                  ? Number(lastRow.search_rank)
                  : undefined,
              )
            : null,
      };
    },

    async listApprovals(
      workspaceId: string,
      workItemId: string,
      executor?: Kysely<Database>,
    ): Promise<Approval[]> {
      const targetDb = executor ?? db;
      const rows = await targetDb
        .selectFrom('approvals')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('work_item_id', '=', workItemId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();

      return rows.map(mapApprovalRow);
    },

    async insertApproval(
      workspaceId: string,
      input: InsertApprovalInput,
      executor?: Kysely<Database>,
    ): Promise<Approval> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .insertInto('approvals')
        .values({
          workspace_id: workspaceId,
          work_item_id: input.workItemId,
          status: 'pending',
          requested_by_user_id: input.requestedByUserId,
          approver_id: input.approverId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return mapApprovalRow(row);
    },

    async decidePendingApproval(
      workspaceId: string,
      approvalId: string,
      input: DecideApprovalInput,
      executor?: Kysely<Database>,
    ): Promise<Approval | undefined> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .updateTable('approvals')
        .set({
          status: input.decision,
          decided_by_user_id: input.decidedByUserId,
          rationale: input.rationale,
          decided_at: sql<Date>`now()`,
          updated_at: sql<Date>`now()`,
        })
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', approvalId)
        .where('status', '=', 'pending')
        .returningAll()
        .executeTakeFirst();

      return row !== undefined ? mapApprovalRow(row) : undefined;
    },

    async listApproverCandidateIds(
      workspaceId: string,
      excludeUserId: string,
      executor?: Kysely<Database>,
    ): Promise<string[]> {
      const targetDb = executor ?? db;
      const rows = await targetDb
        .selectFrom('memberships')
        .select('user_id')
        .where('workspace_id', '=', workspaceId)
        .where('role', 'in', ['owner', 'admin'])
        .where('user_id', '!=', excludeUserId)
        .orderBy('user_id', 'asc')
        .execute();

      return rows.map((row) => row.user_id);
    },

    async isWorkspaceMember(
      workspaceId: string,
      userId: string,
      executor?: Kysely<Database>,
    ): Promise<boolean> {
      const targetDb = executor ?? db;
      const row = await targetDb
        .selectFrom('memberships')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .executeTakeFirst();

      return row !== undefined;
    },
  };
}
