import { context, metrics, trace } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import type { Request, Response } from 'express';
import type { Kysely } from 'kysely';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '../db/types.js';
import { AppError } from './errors.js';
import { createLogger } from './logger.js';
import {
  CROSS_WORKSPACE_DENIALS_METRIC,
  NOTIFICATION_RETRY_METRIC,
  OUTBOX_PENDING_AGE_METRIC,
  recordCrossWorkspaceDenial,
  recordNotificationRetry,
  recordOutboxPendingAgeSeconds,
} from './metrics.js';
import { createWorkspaceGuardMiddleware } from '../middleware/workspace-guard.js';

describe('orbitdesk invariant metrics', () => {
  let meterProvider: MeterProvider | undefined;

  afterEach(async () => {
    if (meterProvider !== undefined) {
      await meterProvider.shutdown();
      meterProvider = undefined;
    }
    metrics.disable();
    trace.disable();
    context.disable();
  });

  it('acts as a safe no-op when OpenTelemetry metrics are disabled', () => {
    metrics.disable();

    expect(() => {
      recordCrossWorkspaceDenial();
      recordOutboxPendingAgeSeconds(-5, { phase: 'poll' });
      recordOutboxPendingAgeSeconds(Number.NaN, { phase: 'delivery' });
      recordOutboxPendingAgeSeconds(1.25);
      recordNotificationRetry();
      recordNotificationRetry({ eventType: 'comment.created' });
    }).not.toThrow();
  });

  it('records all three invariant metrics with exact names and low-cardinality attributes', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter,
      exportIntervalMillis: 60_000,
    });
    meterProvider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(meterProvider);

    recordCrossWorkspaceDenial();
    recordOutboxPendingAgeSeconds(-3, { phase: 'poll' });
    recordOutboxPendingAgeSeconds(4.5, { phase: 'delivery' });
    recordNotificationRetry({ eventType: 'approval.submitted' });

    await meterProvider.forceFlush();

    const exported = exporter.getMetrics();
    const allMetrics = exported.flatMap((batch) =>
      batch.scopeMetrics.flatMap((scopeMetric) => scopeMetric.metrics),
    );

    const denialsMetric = allMetrics.find(
      (item) => item.descriptor.name === CROSS_WORKSPACE_DENIALS_METRIC,
    );
    expect(denialsMetric).toBeDefined();
    expect(denialsMetric?.dataPoints[0]?.value).toBe(1);
    expect(denialsMetric?.dataPoints[0]?.attributes).toEqual({
      code: 'WORKSPACE_ACCESS_DENIED',
    });
    expect(denialsMetric?.dataPoints[0]?.attributes).not.toHaveProperty('userId');
    expect(denialsMetric?.dataPoints[0]?.attributes).not.toHaveProperty('actorUserId');

    const pendingAgeMetric = allMetrics.find(
      (item) => item.descriptor.name === OUTBOX_PENDING_AGE_METRIC,
    );
    expect(pendingAgeMetric).toBeDefined();
    expect(pendingAgeMetric?.descriptor.unit).toBe('s');
    const pollPoint = pendingAgeMetric?.dataPoints.find((dp) => dp.attributes.phase === 'poll');
    const deliveryPoint = pendingAgeMetric?.dataPoints.find(
      (dp) => dp.attributes.phase === 'delivery',
    );
    expect((pollPoint?.value as { sum: number } | undefined)?.sum).toBe(0);
    expect((deliveryPoint?.value as { sum: number } | undefined)?.sum).toBe(4.5);

    const retryMetric = allMetrics.find(
      (item) => item.descriptor.name === NOTIFICATION_RETRY_METRIC,
    );
    expect(retryMetric).toBeDefined();
    expect(retryMetric?.dataPoints[0]?.value).toBe(1);
    expect(retryMetric?.dataPoints[0]?.attributes).toEqual({
      eventType: 'approval.submitted',
    });
  });

  it('increments orbitdesk_cross_workspace_denials_total on 403 WORKSPACE_ACCESS_DENIED without userId labels', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter,
      exportIntervalMillis: 60_000,
    });
    meterProvider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(meterProvider);

    const executeTakeFirst = vi.fn().mockResolvedValue(undefined);
    const queryChain = {
      innerJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      executeTakeFirst,
    };
    const fakeDb = {
      selectFrom: vi.fn().mockReturnValue(queryChain),
    } as unknown as Kysely<Database>;

    const middleware = createWorkspaceGuardMiddleware({ db: fakeDb });
    const req = {
      params: { workspaceId: '11111111-1111-4111-8111-111111111111' },
      auth: {
        user: { id: '22222222-2222-4222-8222-222222222222' },
      },
      log: createLogger({ level: 'silent' }),
    } as unknown as Request;
    const next = vi.fn();

    await middleware(req, {} as Response, next);

    expect(next).toHaveBeenCalledOnce();
    const err = next.mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('WORKSPACE_ACCESS_DENIED');
    expect((err as AppError).status).toBe(403);

    await meterProvider.forceFlush();

    const allMetrics = exporter
      .getMetrics()
      .flatMap((batch) => batch.scopeMetrics.flatMap((scopeMetric) => scopeMetric.metrics));
    const denialsMetric = allMetrics.find(
      (item) => item.descriptor.name === CROSS_WORKSPACE_DENIALS_METRIC,
    );
    expect(denialsMetric?.dataPoints[0]?.value).toBe(1);
    expect(denialsMetric?.dataPoints[0]?.attributes).toEqual({
      code: 'WORKSPACE_ACCESS_DENIED',
    });
    expect(denialsMetric?.dataPoints[0]?.attributes).not.toHaveProperty('userId');
    expect(denialsMetric?.dataPoints[0]?.attributes).not.toHaveProperty('actorUserId');
  });
});
