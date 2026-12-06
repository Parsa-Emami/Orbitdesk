import type {
  ListNotificationsQuery,
  ListNotificationsResponse,
  MarkAllNotificationsReadResponse,
  MarkNotificationReadResponse,
  NotificationDto,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { Database, NotificationRow } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';

export interface NotificationCursor {
  createdAt: string;
  id: string;
}

export interface NotificationListItem extends NotificationDto {
  cursorTs?: string | undefined;
}

export interface ListNotificationsOptions {
  cursor?: NotificationCursor | undefined;
  limit?: number | undefined;
}

export interface NotificationsRepo {
  listByRecipient(
    workspaceId: string,
    recipientUserId: string,
    options?: ListNotificationsOptions,
  ): Promise<NotificationListItem[]>;
  countUnread(workspaceId: string, recipientUserId: string): Promise<number>;
  markRead(
    workspaceId: string,
    recipientUserId: string,
    notificationId: string,
  ): Promise<MarkNotificationReadResponse | null>;
  markAllRead(
    workspaceId: string,
    recipientUserId: string,
  ): Promise<MarkAllNotificationsReadResponse>;
}

function mapNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    recipientUserId: row.recipient_user_id,
    workItemId: row.work_item_id,
    type: row.type,
    title: row.title,
    body: row.body,
    readAt: row.read_at !== null ? row.read_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

function mapNotificationListItem(
  row: NotificationRow & { cursor_ts: string },
): NotificationListItem {
  return {
    ...mapNotificationDto(row),
    cursorTs: row.cursor_ts,
  };
}

async function countUnreadFor(
  executor: Kysely<Database>,
  workspaceId: string,
  recipientUserId: string,
): Promise<number> {
  const row = await executor
    .selectFrom('notifications')
    .select(sql<string>`count(*)`.as('count'))
    .where('workspace_id', '=', workspaceId)
    .where('recipient_user_id', '=', recipientUserId)
    .where('read_at', 'is', null)
    .executeTakeFirstOrThrow();

  return Number(row.count);
}

export function createNotificationsRepo(db: Kysely<Database>): NotificationsRepo {
  return {
    async listByRecipient(
      workspaceId: string,
      recipientUserId: string,
      options: ListNotificationsOptions = {},
    ): Promise<NotificationListItem[]> {
      let query = db
        .selectFrom('notifications')
        .selectAll()
        .select(
          sql<string>`to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
            'cursor_ts',
          ),
        )
        .where('workspace_id', '=', workspaceId)
        .where('recipient_user_id', '=', recipientUserId);

      if (options.cursor !== undefined) {
        const { createdAt, id } = options.cursor;
        query = query.where(
          sql<boolean>`(created_at, id) < (${createdAt}::timestamptz, ${id}::uuid)`,
        );
      }

      const rows = await query
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(options.limit ?? 50)
        .execute();

      return rows.map(mapNotificationListItem);
    },

    countUnread(workspaceId: string, recipientUserId: string): Promise<number> {
      return countUnreadFor(db, workspaceId, recipientUserId);
    },

    async markRead(
      workspaceId: string,
      recipientUserId: string,
      notificationId: string,
    ): Promise<MarkNotificationReadResponse | null> {
      const row = await db
        .updateTable('notifications')
        .set({ read_at: sql<Date>`coalesce(read_at, now())` })
        .where('id', '=', notificationId)
        .where('workspace_id', '=', workspaceId)
        .where('recipient_user_id', '=', recipientUserId)
        .returningAll()
        .executeTakeFirst();

      if (row === undefined) {
        return null;
      }

      const unreadCount = await countUnreadFor(db, workspaceId, recipientUserId);
      return {
        notification: mapNotificationDto(row),
        unreadCount,
      };
    },

    async markAllRead(
      workspaceId: string,
      recipientUserId: string,
    ): Promise<MarkAllNotificationsReadResponse> {
      return db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('notifications')
          .set({ read_at: sql<Date>`now()` })
          .where('workspace_id', '=', workspaceId)
          .where('recipient_user_id', '=', recipientUserId)
          .where('read_at', 'is', null)
          .returning('id')
          .execute();

        const unreadCount = await countUnreadFor(trx, workspaceId, recipientUserId);
        return {
          markedCount: updated.length,
          unreadCount,
        };
      });
    },
  };
}

const notificationCursorSchema = z.object({
  createdAt: z.string().min(1),
  id: z.string().uuid(),
});

function encodeNotificationCursor(cursor: NotificationCursor): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: cursor.createdAt,
      id: cursor.id,
    }),
    'utf8',
  ).toString('base64url');
}

function decodeNotificationCursor(rawCursor: string): NotificationCursor {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed = notificationCursorSchema.parse(JSON.parse(decoded));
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

export async function listNotificationsPage(
  notificationsRepo: NotificationsRepo,
  workspaceId: string,
  recipientUserId: string,
  query: ListNotificationsQuery = {},
): Promise<ListNotificationsResponse> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
  const cursor = query.cursor !== undefined ? decodeNotificationCursor(query.cursor) : undefined;

  const [rows, unreadCount] = await Promise.all([
    notificationsRepo.listByRecipient(workspaceId, recipientUserId, {
      cursor,
      limit: limit + 1,
    }),
    notificationsRepo.countUnread(workspaceId, recipientUserId),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows.at(-1);
  const items: NotificationDto[] = pageRows.map((item) => ({
    id: item.id,
    workspaceId: item.workspaceId,
    recipientUserId: item.recipientUserId,
    workItemId: item.workItemId,
    type: item.type,
    title: item.title,
    body: item.body,
    readAt: item.readAt,
    createdAt: item.createdAt,
  }));

  return {
    items,
    unreadCount,
    nextCursor:
      hasMore && lastRow !== undefined
        ? encodeNotificationCursor({
            createdAt: lastRow.cursorTs ?? lastRow.createdAt,
            id: lastRow.id,
          })
        : null,
  };
}
