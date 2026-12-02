import {
  approvalDecisionSchema,
  workspaceRoleSchema,
  type WorkspaceRole,
} from '@orbitdesk/contracts';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database, OutboxEventRow, OutboxEventStatus } from '../../db/types.js';
import { encryptInvitationToken } from '../../lib/invitation-token-cipher.js';

export type DbExecutor = Kysely<Database> | Transaction<Database>;

export type OutboxEventType =
  'approval.submitted' | 'approval.decided' | 'comment.created' | 'invitation.created';

export interface ApprovalSubmittedOutboxPayload {
  recipientUserId: string;
  workItemId: string;
  workItemTitle: string;
  approvalId: string;
  requestedByUserId: string;
}

export interface ApprovalDecidedOutboxPayload {
  recipientUserId: string;
  workItemId: string;
  workItemTitle: string;
  approvalId: string;
  decision: 'approved' | 'changes_requested' | 'rejected';
  decidedByUserId: string;
  rationale?: string | null | undefined;
}

export interface CommentCreatedOutboxPayload {
  recipientUserId: string;
  workItemId: string;
  workItemTitle: string;
  commentId: string;
  authorUserId: string;
  bodyPreview?: string | undefined;
}

/**
 * Email-only trigger: raw invitation tokens are never stored in plaintext in outbox_events.payload.
 * When provided, only AEAD-encrypted ciphertext (`encryptedToken`) is stored transiently and scrubbed on delivery.
 */
export interface InvitationCreatedOutboxPayload {
  invitationId: string;
  recipientEmail: string;
  role: WorkspaceRole;
  invitedByUserId: string;
  expiresAt: string;
  workspaceName?: string | undefined;
  encryptedToken?: string | undefined;
}

export type EnqueueOutboxEventInput = {
  workspaceId: string;
  idempotencyKey: string;
  availableAt?: Date | undefined;
} & (
  | { eventType: 'approval.submitted'; payload: ApprovalSubmittedOutboxPayload }
  | { eventType: 'approval.decided'; payload: ApprovalDecidedOutboxPayload }
  | { eventType: 'comment.created'; payload: CommentCreatedOutboxPayload }
  | { eventType: 'invitation.created'; payload: InvitationCreatedOutboxPayload }
);

export interface OutboxEvent {
  id: string;
  workspaceId: string;
  idempotencyKey: string;
  eventType: OutboxEventType | (string & {});
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  attempts: number;
  lastError: string | null;
  availableAt: Date;
  deliveredAt: Date | null;
  createdAt: Date;
}

export const approvalSubmittedPayloadSchema = z.object({
  recipientUserId: z.string().uuid(),
  workItemId: z.string().uuid(),
  workItemTitle: z.string().min(1),
  approvalId: z.string().uuid(),
  requestedByUserId: z.string().uuid(),
});

export const approvalDecidedPayloadSchema = z.object({
  recipientUserId: z.string().uuid(),
  workItemId: z.string().uuid(),
  workItemTitle: z.string().min(1),
  approvalId: z.string().uuid(),
  decision: approvalDecisionSchema,
  decidedByUserId: z.string().uuid(),
  rationale: z.string().nullable().optional(),
});

export const commentCreatedPayloadSchema = z.object({
  recipientUserId: z.string().uuid(),
  workItemId: z.string().uuid(),
  workItemTitle: z.string().min(1),
  commentId: z.string().uuid(),
  authorUserId: z.string().uuid(),
  bodyPreview: z.string().optional(),
});

export const invitationCreatedPayloadSchema = z.object({
  invitationId: z.string().uuid(),
  recipientEmail: z.string().email(),
  role: workspaceRoleSchema,
  invitedByUserId: z.string().uuid(),
  expiresAt: z.string().min(1),
  workspaceName: z.string().min(1).optional(),
  encryptedToken: z.string().min(1).optional(),
});

export const outboxEventEnvelopeSchema = z.discriminatedUnion('eventType', [
  z.object({
    eventType: z.literal('approval.submitted'),
    payload: approvalSubmittedPayloadSchema,
  }),
  z.object({
    eventType: z.literal('approval.decided'),
    payload: approvalDecidedPayloadSchema,
  }),
  z.object({
    eventType: z.literal('comment.created'),
    payload: commentCreatedPayloadSchema,
  }),
  z.object({
    eventType: z.literal('invitation.created'),
    payload: invitationCreatedPayloadSchema,
  }),
]);

export type OutboxEventEnvelope = z.infer<typeof outboxEventEnvelopeSchema>;

export function parseOutboxEventEnvelope(
  eventType: string,
  payload: Record<string, unknown>,
): OutboxEventEnvelope {
  return outboxEventEnvelopeSchema.parse({ eventType, payload });
}

export interface FormattedInAppNotification {
  recipientUserId: string;
  workItemId: string;
  title: string;
  body: string;
}

export function formatInAppNotification(
  envelope: Exclude<OutboxEventEnvelope, { eventType: 'invitation.created' }>,
): FormattedInAppNotification {
  switch (envelope.eventType) {
    case 'approval.submitted': {
      const { recipientUserId, workItemId, workItemTitle } = envelope.payload;
      return {
        recipientUserId,
        workItemId,
        title: 'Approval requested',
        body: `Approval requested for "${workItemTitle}".`,
      };
    }
    case 'approval.decided': {
      const { recipientUserId, workItemId, workItemTitle, decision, rationale } = envelope.payload;
      const titleByDecision: Record<typeof decision, string> = {
        approved: 'Work item approved',
        changes_requested: 'Changes requested',
        rejected: 'Work item rejected',
      };
      const rationaleSuffix =
        rationale !== undefined && rationale !== null && rationale.trim().length > 0
          ? ` Rationale: ${rationale.trim()}`
          : '';
      return {
        recipientUserId,
        workItemId,
        title: titleByDecision[decision],
        body: `"${workItemTitle}" was marked ${decision.replace('_', ' ')}.${rationaleSuffix}`,
      };
    }
    case 'comment.created': {
      const { recipientUserId, workItemId, workItemTitle, bodyPreview } = envelope.payload;
      const previewSuffix =
        bodyPreview !== undefined && bodyPreview.trim().length > 0
          ? `: ${bodyPreview.trim()}`
          : '.';
      return {
        recipientUserId,
        workItemId,
        title: 'New comment',
        body: `New comment on "${workItemTitle}"${previewSuffix}`,
      };
    }
  }
}

export function formatInvitationEmail(
  payload: InvitationCreatedOutboxPayload,
  workspaceName: string,
  acceptUrl?: string,
): { subject: string; text: string } {
  const acceptLine =
    acceptUrl !== undefined ? ` Accept this invitation at: ${acceptUrl}` : '';
  return {
    subject: `You're invited to join ${workspaceName} on Orbitdesk`,
    text: `You have been invited to join ${workspaceName} as ${payload.role}.${acceptLine} This invitation expires at ${payload.expiresAt}.`,
  };
}

function mapOutboxRow(row: OutboxEventRow): OutboxEvent {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    idempotencyKey: row.idempotency_key,
    eventType: row.event_type,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    availableAt: row.available_at,
    deliveredAt: row.delivered_at,
    createdAt: row.created_at,
  };
}

export async function enqueueOutboxEvent(
  executor: DbExecutor,
  input: EnqueueOutboxEventInput,
): Promise<OutboxEvent> {
  const inserted = await executor
    .insertInto('outbox_events')
    .values({
      workspace_id: input.workspaceId,
      idempotency_key: input.idempotencyKey,
      event_type: input.eventType,
      payload: input.payload as unknown as Record<string, unknown>,
      available_at: input.availableAt,
    })
    .onConflict((oc) => oc.column('idempotency_key').doNothing())
    .returningAll()
    .executeTakeFirst();

  if (inserted !== undefined) {
    return mapOutboxRow(inserted);
  }

  const existing = await executor
    .selectFrom('outbox_events')
    .selectAll()
    .where('idempotency_key', '=', input.idempotencyKey)
    .executeTakeFirstOrThrow();

  return mapOutboxRow(existing);
}

export interface InvitationCreatedEventSource {
  id: string;
  email: string;
  role: WorkspaceRole;
  invitedByUserId: string;
  expiresAt: string;
}

export interface EnqueueInvitationCreatedEventOptions {
  rawToken?: string | undefined;
  tokenEncryptionSecret?: string | undefined;
}

export function enqueueInvitationCreatedEvent(
  executor: DbExecutor,
  workspaceId: string,
  invitation: InvitationCreatedEventSource,
  options?: EnqueueInvitationCreatedEventOptions,
): Promise<OutboxEvent> {
  let encryptedToken: string | undefined;
  if (options?.rawToken !== undefined) {
    if (options.tokenEncryptionSecret === undefined) {
      throw new Error(
        'tokenEncryptionSecret is required when enqueuing an invitation token for delivery.',
      );
    }
    encryptedToken = encryptInvitationToken(
      options.rawToken,
      options.tokenEncryptionSecret,
      `${workspaceId}:${invitation.id}`,
    );
  }

  return enqueueOutboxEvent(executor, {
    workspaceId,
    idempotencyKey: `invitation.created:${invitation.id}`,
    eventType: 'invitation.created',
    payload: {
      invitationId: invitation.id,
      recipientEmail: invitation.email,
      role: invitation.role,
      invitedByUserId: invitation.invitedByUserId,
      expiresAt: invitation.expiresAt,
      ...(encryptedToken !== undefined ? { encryptedToken } : {}),
    },
  });
}

export const DEFAULT_OUTBOX_LEASE_MS = 60_000;

export interface ClaimDueOutboxEventsOptions {
  now?: Date | undefined;
  batchSize?: number | undefined;
  maxAttempts?: number | undefined;
  workspaceId?: string | undefined;
  leaseMs?: number | undefined;
}

export interface MarkOutboxAttemptFailedInput {
  attempts: number;
  lastError: string;
  availableAt: Date;
  terminal: boolean;
}

export interface MarkOutboxRelayFailedInput {
  lastError: string;
  availableAt: Date;
}

export interface MarkOutboxDeliveredOptions {
  scrubPayloadKeys?: readonly string[] | undefined;
}

export interface OutboxRepo {
  enqueue(input: EnqueueOutboxEventInput, executor?: DbExecutor): Promise<OutboxEvent>;
  claimDueEvents(options?: ClaimDueOutboxEventsOptions): Promise<OutboxEvent[]>;
  getOldestPendingCreatedAt(workspaceId?: string): Promise<Date | null>;
  getById(id: string): Promise<OutboxEvent | null>;
  markDelivered(
    id: string,
    deliveredAt?: Date,
    options?: MarkOutboxDeliveredOptions,
  ): Promise<void>;
  markAttemptFailed(id: string, input: MarkOutboxAttemptFailedInput): Promise<void>;
  markRelayFailed(id: string, input: MarkOutboxRelayFailedInput): Promise<void>;
}

export function createOutboxRepo(db: Kysely<Database>): OutboxRepo {
  return {
    enqueue(input: EnqueueOutboxEventInput, executor: DbExecutor = db): Promise<OutboxEvent> {
      return enqueueOutboxEvent(executor, input);
    },

    async claimDueEvents(options: ClaimDueOutboxEventsOptions = {}): Promise<OutboxEvent[]> {
      const batchSize = options.batchSize ?? 50;
      const maxAttempts = options.maxAttempts ?? 5;
      const leaseMs = options.leaseMs ?? DEFAULT_OUTBOX_LEASE_MS;
      if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
        throw new RangeError('leaseMs must be a positive finite number.');
      }

      return db.transaction().execute(async (trx) => {
        let query = trx
          .selectFrom('outbox_events')
          .select('id')
          .where('status', 'in', ['pending', 'failed', 'processing'])
          .where('attempts', '<', maxAttempts);

        if (options.now !== undefined) {
          query = query.where('available_at', '<=', options.now);
        } else {
          query = query.where(sql<boolean>`available_at <= now()`);
        }

        if (options.workspaceId !== undefined) {
          query = query.where('workspace_id', '=', options.workspaceId);
        }

        const dueRows = await query
          .orderBy('available_at', 'asc')
          .orderBy('created_at', 'asc')
          .limit(batchSize)
          .forUpdate()
          .skipLocked()
          .execute();

        if (dueRows.length === 0) {
          return [];
        }

        const ids = dueRows.map((row) => row.id);
        const leasedAvailableAt =
          options.now !== undefined
            ? new Date(options.now.getTime() + leaseMs)
            : sql<Date>`now() + (${leaseMs} * interval '1 millisecond')`;

        const claimed = await trx
          .updateTable('outbox_events')
          .set({
            status: 'processing',
            available_at: leasedAvailableAt,
          })
          .where('id', 'in', ids)
          .returningAll()
          .execute();

        const byId = new Map(claimed.map((row) => [row.id, mapOutboxRow(row)]));
        return ids
          .map((id) => byId.get(id))
          .filter((event): event is OutboxEvent => event !== undefined);
      });
    },

    async getOldestPendingCreatedAt(workspaceId?: string): Promise<Date | null> {
      let query = db
        .selectFrom('outbox_events')
        .select((eb) => eb.fn.min('created_at').as('oldest_created_at'))
        .where('status', '=', 'pending');

      if (workspaceId !== undefined) {
        query = query.where('workspace_id', '=', workspaceId);
      }

      const row = await query.executeTakeFirst();
      return row?.oldest_created_at ?? null;
    },

    async getById(id: string): Promise<OutboxEvent | null> {
      const row = await db
        .selectFrom('outbox_events')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();

      return row !== undefined ? mapOutboxRow(row) : null;
    },

    async markDelivered(
      id: string,
      deliveredAt: Date = new Date(),
      options?: MarkOutboxDeliveredOptions,
    ): Promise<void> {
      const scrubKeys = options?.scrubPayloadKeys ?? [];
      await db
        .updateTable('outbox_events')
        .set({
          status: 'delivered',
          delivered_at: deliveredAt,
          attempts: sql<number>`attempts + 1`,
          last_error: null,
          ...(scrubKeys.length > 0
            ? {
                payload: sql<Record<string, unknown>>`payload - ${sql.val([...scrubKeys])}::text[]`,
              }
            : {}),
        })
        .where('id', '=', id)
        .where('status', '!=', 'delivered')
        .execute();
    },

    async markAttemptFailed(id: string, input: MarkOutboxAttemptFailedInput): Promise<void> {
      await db
        .updateTable('outbox_events')
        .set({
          attempts: input.attempts,
          last_error: input.lastError,
          available_at: input.availableAt,
          status: input.terminal ? 'failed' : 'processing',
        })
        .where('id', '=', id)
        .where('status', '!=', 'delivered')
        .execute();
    },

    async markRelayFailed(id: string, input: MarkOutboxRelayFailedInput): Promise<void> {
      await db
        .updateTable('outbox_events')
        .set({
          status: 'failed',
          last_error: input.lastError,
          available_at: input.availableAt,
        })
        .where('id', '=', id)
        .where('status', '!=', 'delivered')
        .execute();
    },
  };
}
