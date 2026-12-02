import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  context,
  metrics,
  SpanStatusCode,
  trace,
  type Span,
  type SpanContext,
  type Tracer,
  type TracerProvider,
} from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { NOTIFICATION_RETRY_METRIC, OUTBOX_PENDING_AGE_METRIC } from '../../lib/metrics.js';
import { startWorkerRuntime } from '../../worker.js';
import { createStubEmailAdapter } from './email-adapter.js';
import {
  createNotificationWorker,
  getOutboxBackoffDelayMs,
  OUTBOX_BACKOFF_DELAYS_MS,
  toBullMqJobId,
  type NotificationWorker,
} from './notification-worker.js';
import { createOutboxRepo, enqueueOutboxEvent } from './outbox.repo.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379';

const realMigrationsDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../db/migrations',
);

const silentLogger = createLogger({ level: 'silent' });
const FAST_BACKOFF_DELAYS_MS = [25, 50, 75, 100, 125] as const;

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 10_000,
  intervalMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

async function cleanupWorker(worker: NotificationWorker): Promise<void> {
  try {
    await worker.worker.pause(true);
    await worker.queue.obliterate({ force: true });
  } catch {
    // Queue may already be empty or closed
  }
  await worker.close();
}

describe('transactional outbox repository and BullMQ notification worker', () => {
  let dbClient: DbClient;
  let userId: string;
  let actorId: string;
  let workspaceId: string;
  let workItemId: string;
  const runId = randomUUID().slice(0, 8);

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });

    const recipient = await dbClient.db
      .insertInto('users')
      .values({
        email: `test-outbox-recipient-${runId}@example.com`,
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'Outbox Recipient',
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    userId = recipient.id;

    const actor = await dbClient.db
      .insertInto('users')
      .values({
        email: `test-outbox-actor-${runId}@example.com`,
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'Outbox Actor',
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    actorId = actor.id;

    const workspace = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: `test-outbox-${runId}`,
        name: 'Outbox Test Workspace',
        created_by_user_id: actorId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    workspaceId = workspace.id;

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: workspaceId, user_id: actorId, role: 'owner' },
        { workspace_id: workspaceId, user_id: userId, role: 'admin' },
      ])
      .execute();

    const workItem = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: workspaceId,
        kind: 'request',
        title: 'Upgrade staging RDS instance class',
        requester_id: actorId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    workItemId = workItem.id;
  });

  afterEach(async () => {
    await dbClient.pool.query('DELETE FROM notifications WHERE workspace_id = $1', [workspaceId]);
    await dbClient.pool.query('DELETE FROM outbox_events WHERE workspace_id = $1', [workspaceId]);
  });

  afterAll(async () => {
    await dbClient.pool.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
    await dbClient.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[userId, actorId]]);
    await dbClient.close();
  });

  it('leaves 0 outbox rows, 0 notifications, and 0 emails when the caller transaction rolls back', async () => {
    const idempotencyKey = `test:rollback:${runId}:${randomUUID()}`;
    const emailAdapter = createStubEmailAdapter({ logger: silentLogger });
    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      logger: silentLogger,
      queueName: `test-outbox-rollback-${randomUUID().slice(0, 8)}`,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      await expect(
        dbClient.db.transaction().execute(async (trx) => {
          await enqueueOutboxEvent(trx, {
            workspaceId,
            idempotencyKey,
            eventType: 'comment.created',
            payload: {
              recipientUserId: userId,
              workItemId,
              workItemTitle: 'Upgrade staging RDS instance class',
              commentId: randomUUID(),
              authorUserId: actorId,
              bodyPreview: 'Should be rolled back',
            },
          });
          throw new Error('simulated transaction failure');
        }),
      ).rejects.toThrow('simulated transaction failure');

      const claimed = await worker.pollOnce();
      expect(claimed).toBe(0);

      const outboxRows = await dbClient.db
        .selectFrom('outbox_events')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(outboxRows).toHaveLength(0);

      const notificationRows = await dbClient.db
        .selectFrom('notifications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notificationRows).toHaveLength(0);
      expect(emailAdapter.deliveries).toHaveLength(0);
    } finally {
      await cleanupWorker(worker);
    }
  });

  it('delivers exactly 1 notification and 1 email across transient retry and duplicate re-processing', async () => {
    const idempotencyKey = `approval:submitted:${runId}:${randomUUID()}`;
    let emailAttempts = 0;

    const emailAdapter = createStubEmailAdapter({
      logger: silentLogger,
      onSend: () => {
        emailAttempts += 1;
        if (emailAttempts === 1) {
          throw new Error('transient SMTP timeout');
        }
      },
    });

    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      logger: silentLogger,
      queueName: `test-outbox-retry-${randomUUID().slice(0, 8)}`,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      const event = await enqueueOutboxEvent(dbClient.db, {
        workspaceId,
        idempotencyKey,
        eventType: 'approval.submitted',
        payload: {
          recipientUserId: userId,
          workItemId,
          workItemTitle: 'Upgrade staging RDS instance class',
          approvalId: randomUUID(),
          requestedByUserId: actorId,
        },
      });

      const enqueued = await worker.pollOnce();
      expect(enqueued).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select(['status', 'attempts'])
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      const deliveredOutbox = await dbClient.db
        .selectFrom('outbox_events')
        .selectAll()
        .where('id', '=', event.id)
        .executeTakeFirstOrThrow();
      expect(deliveredOutbox.status).toBe('delivered');
      expect(deliveredOutbox.attempts).toBe(2);
      expect(deliveredOutbox.last_error).toBeNull();

      const notifications = await dbClient.db
        .selectFrom('notifications')
        .selectAll()
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notifications).toHaveLength(1);
      expect(notifications[0]?.email_delivered_at).not.toBeNull();
      expect(emailAdapter.deliveries).toHaveLength(1);

      // Re-processing the same event directly and via BullMQ queue remains a no-op
      await worker.processJobByEventId(event.id);
      await worker.queue.add(
        'deliver',
        { outboxEventId: event.id, idempotencyKey },
        { jobId: toBullMqJobId(`${idempotencyKey}:replay`) },
      );

      await new Promise((r) => setTimeout(r, 150));

      const notificationsAfterReplay = await dbClient.db
        .selectFrom('notifications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notificationsAfterReplay).toHaveLength(1);
      expect(emailAdapter.deliveries).toHaveLength(1);
    } finally {
      await cleanupWorker(worker);
    }
  });

  it('delivers invitation.created as email-only with 0 in-app notification rows', async () => {
    const idempotencyKey = `invitation:created:${runId}:${randomUUID()}`;
    const emailAdapter = createStubEmailAdapter({ logger: silentLogger });
    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      logger: silentLogger,
      queueName: `test-outbox-invite-${randomUUID().slice(0, 8)}`,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      const event = await enqueueOutboxEvent(dbClient.db, {
        workspaceId,
        idempotencyKey,
        eventType: 'invitation.created',
        payload: {
          invitationId: randomUUID(),
          recipientEmail: `invitee-${runId}@example.com`,
          role: 'member',
          invitedByUserId: actorId,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        },
      });

      expect(await worker.pollOnce()).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select('status')
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      expect(emailAdapter.deliveries).toHaveLength(1);
      expect(emailAdapter.deliveries[0]?.to).toBe(`invitee-${runId}@example.com`);
      expect(emailAdapter.deliveries[0]?.subject).toContain('Outbox Test Workspace');

      const notifications = await dbClient.db
        .selectFrom('notifications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notifications).toHaveLength(0);

      // Re-processing does not re-send email
      await worker.processJobByEventId(event.id);
      expect(emailAdapter.deliveries).toHaveLength(1);
    } finally {
      await cleanupWorker(worker);
    }
  });

  it('enforces the 5-attempt backoff schedule and marks outbox_events failed after 5 attempts', async () => {
    expect([1, 2, 3, 4, 5].map((attempt) => getOutboxBackoffDelayMs(attempt))).toEqual([
      ...OUTBOX_BACKOFF_DELAYS_MS,
    ]);
    expect(OUTBOX_BACKOFF_DELAYS_MS).toEqual([1_000, 5_000, 30_000, 120_000, 600_000]);

    const idempotencyKey = `test:terminal-fail:${runId}:${randomUUID()}`;
    const emailAdapter = createStubEmailAdapter({
      logger: silentLogger,
      onSend: () => {
        throw new Error('permanent email provider outage');
      },
    });

    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      logger: silentLogger,
      queueName: `test-outbox-fail-${randomUUID().slice(0, 8)}`,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
      maxAttempts: 5,
    });

    try {
      const event = await enqueueOutboxEvent(dbClient.db, {
        workspaceId,
        idempotencyKey,
        eventType: 'approval.decided',
        payload: {
          recipientUserId: userId,
          workItemId,
          workItemTitle: 'Upgrade staging RDS instance class',
          approvalId: randomUUID(),
          decision: 'approved',
          decidedByUserId: actorId,
          rationale: 'Looks good',
        },
      });

      expect(await worker.pollOnce()).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select(['status', 'attempts'])
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'failed' && row.attempts === 5;
      });

      const failedRow = await dbClient.db
        .selectFrom('outbox_events')
        .selectAll()
        .where('id', '=', event.id)
        .executeTakeFirstOrThrow();
      expect(failedRow.status).toBe('failed');
      expect(failedRow.attempts).toBe(5);
      expect(failedRow.last_error).toContain('permanent email provider outage');

      // Exhausted rows (attempts >= maxAttempts) are not re-claimed by pollOnce
      expect(await worker.pollOnce()).toBe(0);
    } finally {
      await cleanupWorker(worker);
    }
  });

  it('starts worker runtime against live Postgres + Redis, drains an event, and closes cleanly', async () => {
    const idempotencyKey = `test:runtime:${runId}:${randomUUID()}`;
    const emailAdapter = createStubEmailAdapter({ logger: silentLogger });
    const runtime = startWorkerRuntime({
      databaseUrl: DATABASE_URL,
      redisUrl: REDIS_URL,
      logger: silentLogger,
      emailAdapter,
      queueName: `test-outbox-runtime-${randomUUID().slice(0, 8)}`,
      workspaceId,
      pollIntervalMs: 50,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      const event = await enqueueOutboxEvent(dbClient.db, {
        workspaceId,
        idempotencyKey,
        eventType: 'comment.created',
        payload: {
          recipientUserId: userId,
          workItemId,
          workItemTitle: 'Upgrade staging RDS instance class',
          commentId: randomUUID(),
          authorUserId: actorId,
          bodyPreview: 'Runtime smoke test comment',
        },
      });

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select('status')
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      expect(emailAdapter.deliveries).toHaveLength(1);
      expect(emailAdapter.deliveries[0]?.idempotencyKey).toBe(idempotencyKey);
    } finally {
      try {
        await runtime.notificationWorker.worker.pause(true);
        await runtime.notificationWorker.queue.obliterate({ force: true });
      } catch {
        // ignore cleanup race
      }
      await runtime.close();
    }
  });

  it('emits outbox.poll/outbox.deliver spans and records pending age + retry metrics', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter,
      exportIntervalMillis: 60_000,
    });
    const meterProvider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(meterProvider);

    const recordedSpans: Array<{ name: string; ended: boolean; statusCode?: SpanStatusCode }> = [];
    const fakeSpanContext: SpanContext = {
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '0123456789abcdef',
      traceFlags: 1,
    };
    const fakeTracer: Tracer = {
      startSpan: (name) => {
        const entry: { name: string; ended: boolean; statusCode?: SpanStatusCode } = {
          name,
          ended: false,
        };
        recordedSpans.push(entry);
        const span: Span = {
          spanContext: () => fakeSpanContext,
          setAttribute: () => span,
          setAttributes: () => span,
          addEvent: () => span,
          addLink: () => span,
          addLinks: () => span,
          setStatus: (status) => {
            entry.statusCode = status.code;
            return span;
          },
          updateName: () => span,
          end: () => {
            entry.ended = true;
          },
          isRecording: () => true,
          recordException: () => {},
        };
        return span;
      },
      startActiveSpan: ((...args: unknown[]) => {
        const name = args[0] as string;
        const fn = args[args.length - 1] as (span: Span) => unknown;
        const span = fakeTracer.startSpan(name);
        return fn(span);
      }) as Tracer['startActiveSpan'],
    };
    const fakeTracerProvider: TracerProvider = {
      getTracer: () => fakeTracer,
    };
    trace.setGlobalTracerProvider(fakeTracerProvider);

    let sendAttempts = 0;
    const flakyAdapter = {
      send: async () => {
        sendAttempts += 1;
        if (sendAttempts === 1) {
          throw new Error('transient smtp error');
        }
        return { messageId: `msg-${sendAttempts}`, deliveredAt: new Date() };
      },
    };

    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter: flakyAdapter,
      logger: silentLogger,
      queueName: `test-outbox-otel-${randomUUID().slice(0, 8)}`,
      workspaceId,
      maxAttempts: 3,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      const event = await enqueueOutboxEvent(dbClient.db, {
        workspaceId,
        idempotencyKey: `test:otel:${runId}:${randomUUID()}`,
        eventType: 'comment.created',
        payload: {
          recipientUserId: userId,
          workItemId,
          workItemTitle: 'Upgrade staging RDS instance class',
          commentId: randomUUID(),
          authorUserId: actorId,
          bodyPreview: 'Metrics integration check',
        },
      });

      expect(await worker.pollOnce()).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select('status')
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      expect(sendAttempts).toBe(2);
      expect(recordedSpans.some((s) => s.name === 'outbox.poll' && s.ended)).toBe(true);
      expect(
        recordedSpans.some(
          (s) => s.name === 'outbox.deliver' && s.ended && s.statusCode === SpanStatusCode.ERROR,
        ),
      ).toBe(true);
      expect(
        recordedSpans.some(
          (s) => s.name === 'outbox.deliver' && s.ended && s.statusCode !== SpanStatusCode.ERROR,
        ),
      ).toBe(true);

      await meterProvider.forceFlush();

      const allMetrics = exporter
        .getMetrics()
        .flatMap((batch) => batch.scopeMetrics.flatMap((scopeMetric) => scopeMetric.metrics));

      const ageMetric = allMetrics.find((m) => m.descriptor.name === OUTBOX_PENDING_AGE_METRIC);
      expect(ageMetric).toBeDefined();
      expect(ageMetric?.dataPoints.some((dp) => dp.attributes.phase === 'poll')).toBe(true);
      expect(ageMetric?.dataPoints.some((dp) => dp.attributes.phase === 'delivery')).toBe(true);

      const retryMetric = allMetrics.find((m) => m.descriptor.name === NOTIFICATION_RETRY_METRIC);
      expect(retryMetric).toBeDefined();
      expect(retryMetric?.dataPoints[0]?.value).toBe(1);
      expect(retryMetric?.dataPoints[0]?.attributes).toEqual({
        eventType: 'comment.created',
      });
    } finally {
      await cleanupWorker(worker);
      await meterProvider.shutdown();
      metrics.disable();
      trace.disable();
      context.disable();
    }
  });

  it('sets a lease deadline on claim and reclaims expired processing rows after worker crash', async () => {
    const outboxRepo = createOutboxRepo(dbClient.db);
    const idempotencyKey = `test:crash-reclaim:${runId}:${randomUUID()}`;
    const t0 = new Date('2026-01-01T00:00:00.000Z');

    const event = await enqueueOutboxEvent(dbClient.db, {
      workspaceId,
      idempotencyKey,
      availableAt: t0,
      eventType: 'comment.created',
      payload: {
        recipientUserId: userId,
        workItemId,
        workItemTitle: 'Upgrade staging RDS instance class',
        commentId: randomUUID(),
        authorUserId: actorId,
        bodyPreview: 'Crash recovery test',
      },
    });

    // Worker 1 claims the row and crashes before queue.add()
    const initialClaim = await outboxRepo.claimDueEvents({
      workspaceId,
      now: t0,
      maxAttempts: 5,
    });
    expect(initialClaim).toHaveLength(1);
    const firstClaim = initialClaim[0];
    expect(firstClaim?.id).toBe(event.id);
    expect(firstClaim?.status).toBe('processing');
    expect(firstClaim?.availableAt.getTime()).toBeGreaterThan(t0.getTime());

    const leaseDeadline = firstClaim?.availableAt;
    if (leaseDeadline === undefined) {
      throw new Error('Expected leaseDeadline to be defined');
    }

    // Before lease expiry, another worker must not double-claim the row
    const beforeExpiry = await outboxRepo.claimDueEvents({
      workspaceId,
      now: new Date(leaseDeadline.getTime() - 1),
      maxAttempts: 5,
    });
    expect(beforeExpiry).toHaveLength(0);

    // Once the lease expires, a worker reclaims the orphaned processing row
    const reclaimed = await outboxRepo.claimDueEvents({
      workspaceId,
      now: leaseDeadline,
      maxAttempts: 5,
    });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.id).toBe(event.id);
    expect(reclaimed[0]?.availableAt.getTime()).toBeGreaterThan(leaseDeadline.getTime());

    // Simulate expired processing row left behind by a crashed worker, then verify pollOnce delivers it
    await dbClient.db
      .updateTable('outbox_events')
      .set({
        status: 'processing',
        available_at: new Date(Date.now() - 1_000),
      })
      .where('id', '=', event.id)
      .execute();

    const emailAdapter = createStubEmailAdapter({ logger: silentLogger });
    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      logger: silentLogger,
      queueName: `test-outbox-reclaim-${randomUUID().slice(0, 8)}`,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
    });

    try {
      expect(await worker.pollOnce()).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select('status')
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      const notifications = await dbClient.db
        .selectFrom('notifications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notifications).toHaveLength(1);
      expect(emailAdapter.deliveries).toHaveLength(1);
    } finally {
      await cleanupWorker(worker);
    }
  });

  it('reclaims processing rows after non-terminal failure if Redis evicts the delayed BullMQ job', async () => {
    const idempotencyKey = `test:redis-evict:${runId}:${randomUUID()}`;
    const queueName = `test-outbox-evict-${randomUUID().slice(0, 8)}`;

    const failingAdapter = createStubEmailAdapter({
      logger: silentLogger,
      onSend: () => {
        throw new Error('transient SMTP outage before redis restart');
      },
    });

    const worker1 = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter: failingAdapter,
      logger: silentLogger,
      queueName,
      workspaceId,
      backoffDelaysMs: [60_000, 60_000, 60_000, 60_000, 60_000],
      maxAttempts: 5,
    });

    const event = await enqueueOutboxEvent(dbClient.db, {
      workspaceId,
      idempotencyKey,
      eventType: 'approval.submitted',
      payload: {
        recipientUserId: userId,
        workItemId,
        workItemTitle: 'Upgrade staging RDS instance class',
        approvalId: randomUUID(),
        requestedByUserId: actorId,
      },
    });

    try {
      expect(await worker1.pollOnce()).toBe(1);

      // Wait until attempt 1 fails non-terminally and leaves row in status = 'processing' with attempts = 1
      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select(['status', 'attempts'])
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'processing' && row.attempts === 1;
      });
    } finally {
      // Simulate Redis restart / eviction wiping all delayed BullMQ jobs
      await cleanupWorker(worker1);
    }

    // Fast-forward lease expiry on the orphaned processing row
    await dbClient.db
      .updateTable('outbox_events')
      .set({ available_at: new Date(Date.now() - 1_000) })
      .where('id', '=', event.id)
      .execute();

    const recoveringAdapter = createStubEmailAdapter({ logger: silentLogger });
    const worker2 = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter: recoveringAdapter,
      logger: silentLogger,
      queueName,
      workspaceId,
      backoffDelaysMs: FAST_BACKOFF_DELAYS_MS,
      maxAttempts: 5,
    });

    try {
      expect(await worker2.pollOnce()).toBe(1);

      await waitForCondition(async () => {
        const row = await dbClient.db
          .selectFrom('outbox_events')
          .select(['status', 'attempts'])
          .where('id', '=', event.id)
          .executeTakeFirst();
        return row?.status === 'delivered';
      });

      const delivered = await dbClient.db
        .selectFrom('outbox_events')
        .selectAll()
        .where('id', '=', event.id)
        .executeTakeFirstOrThrow();
      expect(delivered.status).toBe('delivered');
      expect(delivered.attempts).toBe(2);
      expect(delivered.last_error).toBeNull();

      const notifications = await dbClient.db
        .selectFrom('notifications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .execute();
      expect(notifications).toHaveLength(1);
      expect(recoveringAdapter.deliveries).toHaveLength(1);
    } finally {
      await cleanupWorker(worker2);
    }
  });

  it('does not reclaim exhausted processing rows and prevents late failures from regressing delivered rows', async () => {
    const outboxRepo = createOutboxRepo(dbClient.db);
    const t0 = new Date('2026-01-01T00:00:00.000Z');

    const exhaustedEvent = await enqueueOutboxEvent(dbClient.db, {
      workspaceId,
      idempotencyKey: `test:exhausted-processing:${runId}:${randomUUID()}`,
      availableAt: t0,
      eventType: 'comment.created',
      payload: {
        recipientUserId: userId,
        workItemId,
        workItemTitle: 'Upgrade staging RDS instance class',
        commentId: randomUUID(),
        authorUserId: actorId,
      },
    });

    await dbClient.db
      .updateTable('outbox_events')
      .set({
        status: 'processing',
        attempts: 5,
        available_at: new Date(t0.getTime() - 1_000),
      })
      .where('id', '=', exhaustedEvent.id)
      .execute();

    const claimedExhausted = await outboxRepo.claimDueEvents({
      workspaceId,
      now: t0,
      maxAttempts: 5,
      leaseMs: 5_000,
    });
    expect(claimedExhausted).toHaveLength(0);

    const deliveredEvent = await enqueueOutboxEvent(dbClient.db, {
      workspaceId,
      idempotencyKey: `test:delivered-guard:${runId}:${randomUUID()}`,
      availableAt: t0,
      eventType: 'comment.created',
      payload: {
        recipientUserId: userId,
        workItemId,
        workItemTitle: 'Upgrade staging RDS instance class',
        commentId: randomUUID(),
        authorUserId: actorId,
      },
    });

    await outboxRepo.markDelivered(deliveredEvent.id, t0);
    await outboxRepo.markAttemptFailed(deliveredEvent.id, {
      attempts: 2,
      lastError: 'late timeout from stale worker',
      availableAt: new Date(t0.getTime() + 5_000),
      terminal: false,
    });
    await outboxRepo.markRelayFailed(deliveredEvent.id, {
      lastError: 'late relay error from stale worker',
      availableAt: new Date(t0.getTime() + 5_000),
    });

    const afterLateFailures = await outboxRepo.getById(deliveredEvent.id);
    expect(afterLateFailures?.status).toBe('delivered');
    expect(afterLateFailures?.attempts).toBe(1);
    expect(afterLateFailures?.lastError).toBeNull();
  });
});
