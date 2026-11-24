import type { AuditEntityType } from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { AuditEntryRow, Database } from '../../db/types.js';

export interface InsertAuditEntryInput {
  workspaceId: string;
  actorUserId: string;
  entityType: AuditEntityType;
  entityId: string;
  action: string;
  metadata?: Record<string, unknown>;
}

export interface ListAuditEntriesOptions {
  entityType?: AuditEntityType;
  entityId?: string;
  limit?: number;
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
