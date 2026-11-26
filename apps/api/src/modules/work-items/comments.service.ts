import type {
  Comment,
  CreateCommentBody,
  CreateCommentResponse,
  ListCommentsQuery,
  ListCommentsResponse,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { CommentRow, Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry, serializeAuditEntryDto } from '../identity/audit.repo.js';
import { enqueueOutboxEvent } from '../notifications/outbox.repo.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface CommentsServiceDependencies {
  db: Kysely<Database>;
  workItemsRepo?: WorkItemsRepo;
}

export interface CommentsService {
  listComments(
    workspaceId: string,
    workItemId: string,
    query?: ListCommentsQuery,
  ): Promise<ListCommentsResponse>;
  createComment(
    workspaceId: string,
    actorUserId: string,
    workItemId: string,
    input: CreateCommentBody,
  ): Promise<CreateCommentResponse>;
}

const commentCursorSchema = z.object({
  createdAt: z.string().min(1),
  id: z.string().uuid(),
});

function mapCommentRow(row: CommentRow): Comment {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workItemId: row.work_item_id,
    authorId: row.author_id,
    body: row.body,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(
    JSON.stringify({
      createdAt,
      id,
    }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(rawCursor: string): { createdAt: string; id: string } {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed = commentCursorSchema.parse(JSON.parse(decoded));
    if (Number.isNaN(Date.parse(parsed.createdAt))) {
      throw new Error('Invalid cursor timestamp');
    }
    return {
      createdAt: parsed.createdAt,
      id: parsed.id,
    };
  } catch {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      detail: 'Invalid pagination cursor.',
      errors: [{ field: 'cursor', message: 'Invalid pagination cursor.' }],
    });
  }
}

export function createCommentsService(deps: CommentsServiceDependencies): CommentsService {
  const workItemsRepo = deps.workItemsRepo ?? createWorkItemsRepo(deps.db);

  return {
    async listComments(
      workspaceId: string,
      workItemId: string,
      query: ListCommentsQuery = {},
    ): Promise<ListCommentsResponse> {
      const workItem = await workItemsRepo.findById(workspaceId, workItemId);
      if (workItem === undefined) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Work item not found.',
        });
      }

      const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
      let dbQuery = deps.db
        .selectFrom('comments')
        .selectAll()
        .select(
          sql<string>`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
            'cursor_ts',
          ),
        )
        .where('workspace_id', '=', workspaceId)
        .where('work_item_id', '=', workItemId);

      if (query.cursor !== undefined) {
        const cursor = decodeCursor(query.cursor);
        dbQuery = dbQuery.where(
          sql<boolean>`(created_at, id) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`,
        );
      }

      const rows = await dbQuery
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .limit(limit + 1)
        .execute();

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map(mapCommentRow);
      const lastRow = pageRows.at(-1);

      return {
        items,
        nextCursor:
          hasMore && lastRow !== undefined ? encodeCursor(lastRow.cursor_ts, lastRow.id) : null,
      };
    },

    async createComment(
      workspaceId: string,
      actorUserId: string,
      workItemId: string,
      input: CreateCommentBody,
    ): Promise<CreateCommentResponse> {
      return deps.db.transaction().execute(async (trx) => {
        const workItem = await workItemsRepo.findById(workspaceId, workItemId, trx);
        if (workItem === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Work item not found.',
          });
        }

        const insertedRow = await trx
          .insertInto('comments')
          .values({
            workspace_id: workspaceId,
            work_item_id: workItemId,
            author_id: actorUserId,
            body: input.body,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        const comment = mapCommentRow(insertedRow);

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId,
          entityType: 'comment',
          entityId: comment.id,
          action: 'comment.created',
          metadata: {
            workItemId,
          },
        });

        const candidateIds = new Set<string>([workItem.requesterId]);
        if (workItem.assigneeId !== null) {
          candidateIds.add(workItem.assigneeId);
        }
        candidateIds.delete(actorUserId);

        for (const recipientUserId of candidateIds) {
          await enqueueOutboxEvent(trx, {
            workspaceId,
            idempotencyKey: `comment.created:${comment.id}:${recipientUserId}`,
            eventType: 'comment.created',
            payload: {
              recipientUserId,
              workItemId: workItem.id,
              workItemTitle: workItem.title,
              commentId: comment.id,
              authorUserId: actorUserId,
              bodyPreview: input.body.slice(0, 160),
            },
          });
        }

        return {
          comment,
          auditEntry: serializeAuditEntryDto(auditEntry),
        };
      });
    },
  };
}
