import { createHash } from 'node:crypto';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { sql, type Kysely } from 'kysely';
import type { Logger } from 'pino';
import type { Database } from '../../db/types.js';
import { decryptInvitationToken } from '../../lib/invitation-token-cipher.js';
import { recordNotificationRetry, recordOutboxPendingAgeSeconds } from '../../lib/metrics.js';
import type { EmailAdapter } from './email-adapter.js';
import {
  createOutboxRepo,
  DEFAULT_OUTBOX_LEASE_MS,
  formatInAppNotification,
  formatInvitationEmail,
  parseOutboxEventEnvelope,
} from './outbox.repo.js';

const tracer = trace.getTracer('orbitdesk');

export const OUTBOX_QUEUE_NAME = 'orbitdesk-outbox-notifications';
export const OUTBOX_BACKOFF_TYPE = 'orbitdesk-outbox';
export const OUTBOX_BACKOFF_DELAYS_MS = [1_000, 5_000, 30_000, 120_000, 600_000] as const;
export const DEFAULT_MAX_OUTBOX_ATTEMPTS = 5;

export function getOutboxBackoffDelayMs(
  attemptsMade: number,
  delaysMs: readonly number[] = OUTBOX_BACKOFF_DELAYS_MS,
): number {
  const index = Math.min(Math.max(attemptsMade - 1, 0), delaysMs.length - 1);
  return delaysMs[index] ?? 600_000;
}

export function toBullMqJobId(idempotencyKey: string): string {
  return `outbox_${createHash('sha256').update(idempotencyKey).digest('hex')}`;
}

export interface OutboxJobData {
  outboxEventId: string;
  idempotencyKey: string;
}

export interface CreateNotificationWorkerOptions {
  db: Kysely<Database>;
  redisUrl: string;
  emailAdapter: EmailAdapter;
  logger?: Logger | undefined;
  queueName?: string | undefined;
  workspaceId?: string | undefined;
  pollIntervalMs?: number | undefined;
  batchSize?: number | undefined;
  concurrency?: number | undefined;
  maxAttempts?: number | undefined;
  leaseMs?: number | undefined;
  backoffDelaysMs?: readonly number[] | undefined;
  tokenEncryptionSecret?: string | undefined;
  appUrl?: string | undefined;
}

export interface NotificationWorker {
  start(): void;
  pollOnce(): Promise<number>;
  processJobByEventId(outboxEventId: string, jobAttemptsExhausted?: boolean): Promise<void>;
  close(): Promise<void>;
  readonly queue: Queue<OutboxJobData>;
  readonly worker: Worker<OutboxJobData>;
}

function createBullMqRedisConnection(redisUrl: string, role: string, logger?: Logger): Redis {
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  connection.on('error', (err) => {
    logger?.error({ err, role }, 'bullmq redis connection error');
  });

  return connection;
}

async function closeRedisConnection(connection: Redis): Promise<void> {
  if (connection.status === 'end') {
    return;
  }
  try {
    await connection.quit();
  } catch {
    connection.disconnect();
  }
}

export function createNotificationWorker(
  options: CreateNotificationWorkerOptions,
): NotificationWorker {
  const {
    db,
    redisUrl,
    emailAdapter,
    logger,
    queueName = OUTBOX_QUEUE_NAME,
    workspaceId,
    pollIntervalMs = 1_000,
    batchSize = 50,
    concurrency = 5,
    maxAttempts = DEFAULT_MAX_OUTBOX_ATTEMPTS,
    leaseMs = DEFAULT_OUTBOX_LEASE_MS,
    backoffDelaysMs = OUTBOX_BACKOFF_DELAYS_MS,
    tokenEncryptionSecret,
    appUrl = 'http://localhost:3000',
  } = options;
  const normalizedAppUrl = appUrl.replace(/\/+$/, '');

  const outboxRepo = createOutboxRepo(db);
  const queueConnection = createBullMqRedisConnection(redisUrl, 'queue', logger);
  const workerConnection = createBullMqRedisConnection(redisUrl, 'worker', logger);

  const queue = new Queue<OutboxJobData>(queueName, {
    connection: queueConnection,
    defaultJobOptions: {
      attempts: maxAttempts,
      backoff: {
        type: OUTBOX_BACKOFF_TYPE,
      },
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  async function processJobByEventId(
    outboxEventId: string,
    jobAttemptsExhausted = false,
  ): Promise<void> {
    return tracer.startActiveSpan('outbox.deliver', async (span) => {
      span.setAttributes({
        'messaging.system': 'bullmq',
        'messaging.destination.name': queueName,
        'orbitdesk.outbox.event_id': outboxEventId,
      });

      try {
        const row = await outboxRepo.getById(outboxEventId);
        if (
          row === null ||
          row.status === 'delivered' ||
          (row.status === 'failed' && row.attempts >= maxAttempts)
        ) {
          return;
        }

        span.setAttribute('orbitdesk.outbox.event_type', row.eventType);

        try {
          const envelope = parseOutboxEventEnvelope(row.eventType, row.payload);

          if (envelope.eventType === 'invitation.created') {
            let workspaceName = envelope.payload.workspaceName;
            if (workspaceName === undefined) {
              const workspace = await db
                .selectFrom('workspaces')
                .select('name')
                .where('id', '=', row.workspaceId)
                .executeTakeFirst();
              workspaceName = workspace?.name ?? 'Orbitdesk';
            }

            let acceptUrl: string | undefined;
            if (envelope.payload.encryptedToken !== undefined) {
              if (tokenEncryptionSecret === undefined) {
                throw new Error(
                  'Notification worker is missing tokenEncryptionSecret to decrypt invitation token.',
                );
              }
              const rawToken = decryptInvitationToken(
                envelope.payload.encryptedToken,
                tokenEncryptionSecret,
                `${row.workspaceId}:${envelope.payload.invitationId}`,
              );
              acceptUrl = `${normalizedAppUrl}/invitations/${rawToken}`;
            }

            const email = formatInvitationEmail(envelope.payload, workspaceName, acceptUrl);
            if (row.deliveredAt === null) {
              await emailAdapter.send({
                to: envelope.payload.recipientEmail,
                subject: email.subject,
                text: email.text,
                idempotencyKey: row.idempotencyKey,
                metadata: {
                  workspaceId: row.workspaceId,
                  eventType: row.eventType,
                },
              });
            }

            const deliveredAt = new Date();
            await outboxRepo.markDelivered(row.id, deliveredAt, {
              scrubPayloadKeys: ['encryptedToken'],
            });
            recordOutboxPendingAgeSeconds(
              Math.max(0, (deliveredAt.getTime() - row.createdAt.getTime()) / 1000),
              { phase: 'delivery' },
            );
            return;
          }

          const content = formatInAppNotification(envelope);
          const recipient = await db
            .selectFrom('users')
            .select(['id', 'email', 'display_name'])
            .where('id', '=', content.recipientUserId)
            .executeTakeFirst();

          if (recipient === undefined) {
            await outboxRepo.markDelivered(row.id);
            return;
          }

          await db
            .insertInto('notifications')
            .values({
              workspace_id: row.workspaceId,
              recipient_user_id: content.recipientUserId,
              work_item_id: content.workItemId,
              idempotency_key: row.idempotencyKey,
              type: row.eventType,
              title: content.title,
              body: content.body,
            })
            .onConflict((oc) => oc.column('idempotency_key').doNothing())
            .execute();

          const notification = await db
            .selectFrom('notifications')
            .select(['id', 'email_delivered_at'])
            .where('idempotency_key', '=', row.idempotencyKey)
            .executeTakeFirstOrThrow();

          if (notification.email_delivered_at === null) {
            await emailAdapter.send({
              to: recipient.email,
              subject: content.title,
              text: content.body,
              idempotencyKey: row.idempotencyKey,
              metadata: {
                workspaceId: row.workspaceId,
                notificationId: notification.id,
                eventType: row.eventType,
              },
            });
          }

          const deliveredAt = new Date();
          await db.transaction().execute(async (trx) => {
            await trx
              .updateTable('notifications')
              .set({
                email_delivered_at: sql<Date>`coalesce(email_delivered_at, now())`,
              })
              .where('id', '=', notification.id)
              .execute();

            await trx
              .updateTable('outbox_events')
              .set({
                status: 'delivered',
                delivered_at: deliveredAt,
                attempts: sql<number>`attempts + 1`,
                last_error: null,
              })
              .where('id', '=', row.id)
              .where('status', '!=', 'delivered')
              .execute();
          });

          recordOutboxPendingAgeSeconds(
            Math.max(0, (deliveredAt.getTime() - row.createdAt.getTime()) / 1000),
            { phase: 'delivery' },
          );
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          const nextAttempts = row.attempts + 1;
          const delayMs = getOutboxBackoffDelayMs(nextAttempts, backoffDelaysMs);
          const terminal = nextAttempts >= maxAttempts || jobAttemptsExhausted;
          const nextAvailableAt = new Date(Date.now() + delayMs + (terminal ? 0 : leaseMs));

          await outboxRepo.markAttemptFailed(row.id, {
            attempts: nextAttempts,
            lastError: errorMessage,
            availableAt: nextAvailableAt,
            terminal,
          });

          if (!terminal) {
            recordNotificationRetry({ eventType: row.eventType });
          }

          if (err instanceof Error) {
            span.recordException(err);
          }
          span.setStatus({ code: SpanStatusCode.ERROR, message: errorMessage });
          throw err;
        }
      } finally {
        span.end();
      }
    });
  }

  const worker = new Worker<OutboxJobData>(
    queueName,
    async (job) => {
      const configuredAttempts = job.opts.attempts ?? maxAttempts;
      const isFinalJobAttempt = job.attemptsMade + 1 >= configuredAttempts;
      await processJobByEventId(job.data.outboxEventId, isFinalJobAttempt);
    },
    {
      connection: workerConnection,
      concurrency,
      settings: {
        backoffStrategy: (attemptsMade: number) =>
          getOutboxBackoffDelayMs(attemptsMade, backoffDelaysMs),
      },
    },
  );

  worker.on('failed', (job, err) => {
    logger?.error(
      {
        outboxEventId: job?.data.outboxEventId,
        idempotencyKey: job?.data.idempotencyKey,
        attemptsMade: job?.attemptsMade,
        err,
      },
      'outbox notification job failed',
    );
  });

  worker.on('stalled', (jobId) => {
    logger?.warn({ jobId }, 'outbox notification job stalled');
  });

  worker.on('error', (err) => {
    logger?.error({ err }, 'outbox notification worker error');
  });

  let pollTimer: NodeJS.Timeout | null = null;
  let inFlightPoll: Promise<number> | null = null;
  let isClosed = false;

  async function runPoll(): Promise<number> {
    return tracer.startActiveSpan('outbox.poll', async (span) => {
      span.setAttributes({
        'messaging.system': 'bullmq',
        'messaging.destination.name': queueName,
      });

      try {
        if (isClosed) {
          return 0;
        }

        const oldestPendingCreatedAt = await outboxRepo.getOldestPendingCreatedAt(workspaceId);
        if (oldestPendingCreatedAt !== null) {
          recordOutboxPendingAgeSeconds(
            Math.max(0, (Date.now() - oldestPendingCreatedAt.getTime()) / 1000),
            { phase: 'poll' },
          );
        }

        const claimed = await outboxRepo.claimDueEvents({
          batchSize,
          maxAttempts,
          workspaceId,
          leaseMs,
        });

        let enqueuedCount = 0;
        for (const event of claimed) {
          try {
            const remainingAttempts = Math.max(1, maxAttempts - event.attempts);
            await queue.add(
              'deliver',
              {
                outboxEventId: event.id,
                idempotencyKey: event.idempotencyKey,
              },
              {
                jobId: toBullMqJobId(event.idempotencyKey),
                attempts: remainingAttempts,
              },
            );
            enqueuedCount += 1;
          } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            const retryAt = new Date(Date.now() + getOutboxBackoffDelayMs(1, backoffDelaysMs));
            await outboxRepo.markRelayFailed(event.id, {
              lastError: errorMessage,
              availableAt: retryAt,
            });
            recordNotificationRetry({ eventType: event.eventType });
            logger?.error(
              { outboxEventId: event.id, idempotencyKey: event.idempotencyKey, err },
              'failed to relay outbox event to bullmq',
            );
          }
        }

        span.setAttributes({
          'orbitdesk.outbox.claimed_count': claimed.length,
          'orbitdesk.outbox.enqueued_count': enqueuedCount,
        });

        return enqueuedCount;
      } catch (err) {
        if (err instanceof Error) {
          span.recordException(err);
        }
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  function pollOnce(): Promise<number> {
    if (inFlightPoll !== null) {
      return inFlightPoll;
    }
    const promise = runPoll().finally(() => {
      inFlightPoll = null;
    });
    inFlightPoll = promise;
    return promise;
  }

  return {
    queue,
    worker,
    pollOnce,
    processJobByEventId,

    start(): void {
      if (pollTimer !== null || isClosed) {
        return;
      }
      void pollOnce().catch((err: unknown) => {
        logger?.error({ err }, 'outbox poll iteration failed');
      });
      pollTimer = setInterval(() => {
        void pollOnce().catch((err: unknown) => {
          logger?.error({ err }, 'outbox poll iteration failed');
        });
      }, pollIntervalMs);
      pollTimer.unref();
    },

    async close(): Promise<void> {
      if (isClosed) {
        return;
      }
      isClosed = true;

      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }

      if (inFlightPoll !== null) {
        await inFlightPoll.catch(() => undefined);
      }

      await worker.close();
      await queue.close();
      await Promise.allSettled([
        closeRedisConnection(workerConnection),
        closeRedisConnection(queueConnection),
      ]);
    },
  };
}
