import type {
  AuditEntityType,
  AuditEntryDto,
  ListAuditEntriesQuery,
  ListAuditEntriesResponse,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { AuditEntryRow, Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';

export interface InsertAuditEntryInput {
  workspaceId: string;
  actorUserId: string;
  entityType: AuditEntityType;
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
}

export interface AuditEntryCursor {
  createdAt: Date;
  id: string;
}

export interface ListAuditEntriesOptions {
  entityType?: AuditEntityType | undefined;
  entityId?: string | undefined;
  /**
   * Lists the Work Item's own entries together with the Comment, Attachment, and
   * Approval entries whose `metadata.workItemId` references it.
   */
  workItemId?: string | undefined;
  cursor?: AuditEntryCursor | undefined;
  limit?: number | undefined;
}

export interface AuditEntry {
  id: string;
  workspaceId: string;
  actorUserId: string;
  entityType: AuditEntityType;
  entityId: string;
  action: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface AuditRepo {
  insert(input: InsertAuditEntryInput, executor?: Kysely<Database>): Promise<AuditEntry>;
  listByWorkspace(workspaceId: string, options?: ListAuditEntriesOptions): Promise<AuditEntry[]>;
}

function mapAuditEntryRow(row: AuditEntryRow): AuditEntry {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    actorUserId: row.actor_user_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    metadata: row.metadata,
    createdAt: row.created_at,
  };
}

/**
 * Appends an immutable audit entry within the provided Kysely executor or transaction.
 */
export async function appendAuditEntry(
  executor: Kysely<Database>,
  input: InsertAuditEntryInput,
): Promise<AuditEntry> {
  const row = await executor
    .insertInto('audit_entries')
    .values({
      workspace_id: input.workspaceId,
      actor_user_id: input.actorUserId,
      entity_type: input.entityType,
      entity_id: input.entityId,
      action: input.action,
      metadata: input.metadata ?? {},
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  return mapAuditEntryRow(row);
}

/**
 * Creates an append-only audit entry repository scoped by workspaceId.
 */
export function createAuditRepo(db: Kysely<Database>): AuditRepo {
  return {
    async insert(input: InsertAuditEntryInput, executor?: Kysely<Database>): Promise<AuditEntry> {
      return appendAuditEntry(executor ?? db, input);
    },

    async listByWorkspace(
      workspaceId: string,
      options: ListAuditEntriesOptions = {},
    ): Promise<AuditEntry[]> {
      let query = db
        .selectFrom('audit_entries')
        .selectAll()
        .where('workspace_id', '=', workspaceId);

      if (options.entityType !== undefined) {
        query = query.where('entity_type', '=', options.entityType);
      }

      if (options.entityId !== undefined) {
        query = query.where('entity_id', '=', options.entityId);
      }

      if (options.workItemId !== undefined) {
        const workItemId = options.workItemId;
        query = query.where(
          sql<boolean>`(
            (entity_type = 'work_item' and entity_id = ${workItemId}::uuid)
            or (
              entity_type in ('comment', 'attachment', 'approval')
              and metadata ->> 'workItemId' = ${workItemId}
            )
          )`,
        );
      }

      if (options.cursor !== undefined) {
        const { createdAt, id } = options.cursor;
        query = query.where((eb) =>
          eb.or([
            eb('created_at', '<', createdAt),
            eb.and([eb('created_at', '=', createdAt), eb('id', '<', id)]),
          ]),
        );
      }

      const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
      const rows = await query
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit)
        .execute();

      return rows.map(mapAuditEntryRow);
    },
  };
}

const auditEntryCursorSchema = z.object({
  createdAt: z.string().datetime(),
  id: z.string().uuid(),
});

function encodeAuditCursor(entry: AuditEntryDto): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: entry.createdAt,
      id: entry.id,
    }),
    'utf8',
  ).toString('base64url');
}

function decodeAuditCursor(rawCursor: string): AuditEntryCursor {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed = auditEntryCursorSchema.parse(JSON.parse(decoded));
    return {
      createdAt: new Date(parsed.createdAt),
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

export function serializeAuditEntryDto(entry: AuditEntry): AuditEntryDto {
  return {
    id: entry.id,
    workspaceId: entry.workspaceId,
    actorUserId: entry.actorUserId,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    metadata: entry.metadata,
    createdAt: entry.createdAt.toISOString(),
  };
}

export async function listWorkspaceAuditEntriesPage(
  auditRepo: AuditRepo,
  workspaceId: string,
  query: ListAuditEntriesQuery = {},
): Promise<ListAuditEntriesResponse> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
  const cursor = query.cursor !== undefined ? decodeAuditCursor(query.cursor) : undefined;

  const rows = await auditRepo.listByWorkspace(workspaceId, {
    entityType: query.entityType,
    entityId: query.entityId,
    cursor,
    limit: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(serializeAuditEntryDto);
  const lastItem = items.at(-1);

  return {
    items,
    nextCursor: hasMore && lastItem !== undefined ? encodeAuditCursor(lastItem) : null,
  };
}
