import { AsyncLocalStorage } from 'node:async_hooks';
import {
  context,
  metrics,
  propagation,
  ROOT_CONTEXT,
  trace,
  TraceFlags,
  type Context,
  type ContextManager,
} from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './logger.js';

const mocks = vi.hoisted(() => ({
  nodeSdkCtor: vi.fn(),
  sdkStart: vi.fn(),
  sdkShutdown: vi.fn(),
  traceExporterCtor: vi.fn(),
  metricExporterCtor: vi.fn(),
  metricReaderCtor: vi.fn(),
  httpInstrumentationCtor: vi.fn(),
  expressInstrumentationCtor: vi.fn(),
  pgInstrumentationCtor: vi.fn(),
  ioredisInstrumentationCtor: vi.fn(),
}));

vi.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: class MockNodeSDK {
    constructor(config: unknown) {
      mocks.nodeSdkCtor(config);
    }

    start(): void {
      mocks.sdkStart();
    }

    shutdown(): Promise<void> {
      return mocks.sdkShutdown();
    }
  },
}));

vi.mock('@opentelemetry/exporter-trace-otlp-http', () => ({
  OTLPTraceExporter: function MockOTLPTraceExporter(config: unknown) {
    mocks.traceExporterCtor(config);
  },
}));

vi.mock('@opentelemetry/exporter-metrics-otlp-http', () => ({
  OTLPMetricExporter: function MockOTLPMetricExporter(config: unknown) {
    mocks.metricExporterCtor(config);
  },
}));

vi.mock('@opentelemetry/sdk-metrics', () => ({
  PeriodicExportingMetricReader: function MockPeriodicExportingMetricReader(config: unknown) {
    mocks.metricReaderCtor(config);
  },
}));

vi.mock('@opentelemetry/instrumentation-http', () => ({
  HttpInstrumentation: function MockHttpInstrumentation() {
    mocks.httpInstrumentationCtor();
  },
}));

vi.mock('@opentelemetry/instrumentation-express', () => ({
  ExpressInstrumentation: function MockExpressInstrumentation() {
    mocks.expressInstrumentationCtor();
  },
}));

vi.mock('@opentelemetry/instrumentation-pg', () => ({
  PgInstrumentation: function MockPgInstrumentation() {
    mocks.pgInstrumentationCtor();
  },
}));

vi.mock('@opentelemetry/instrumentation-ioredis', () => ({
  IORedisInstrumentation: function MockIORedisInstrumentation() {
    mocks.ioredisInstrumentationCtor();
  },
}));

import { initTelemetry } from './telemetry.js';

describe('initTelemetry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sdkShutdown.mockResolvedValue(undefined);
  });

  afterEach(() => {
    trace.disable();
    metrics.disable();
    context.disable();
    propagation.disable();
  });

  it('returns disabled no-op handle when otlpEndpoint is undefined or blank', async () => {
    const logger = createLogger({ level: 'silent' });
    const debugSpy = vi.spyOn(logger, 'debug');

    const undefinedHandle = initTelemetry({
      serviceName: 'orbitdesk-api',
      otlpEndpoint: undefined,
      logger,
    });
    const blankHandle = initTelemetry({
      serviceName: 'orbitdesk-api',
      otlpEndpoint: '   ',
      logger,
    });

    expect(undefinedHandle.enabled).toBe(false);
    expect(blankHandle.enabled).toBe(false);
    expect(mocks.nodeSdkCtor).not.toHaveBeenCalled();
    expect(mocks.sdkStart).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledTimes(2);

    await expect(undefinedHandle.shutdown()).resolves.toBeUndefined();
    await expect(blankHandle.shutdown()).resolves.toBeUndefined();
  });

  it('configures OTLP/HTTP trace and metric exporters, resource, and targeted instrumentations', () => {
    const logger = createLogger({ level: 'silent' });
    const infoSpy = vi.spyOn(logger, 'info');

    const handle = initTelemetry({
      serviceName: 'orbitdesk-worker',
      otlpEndpoint: 'http://user:secret@localhost:4318/',
      logger,
    });

    expect(handle.enabled).toBe(true);
    expect(mocks.traceExporterCtor).toHaveBeenCalledWith({
      url: 'http://user:secret@localhost:4318/v1/traces',
    });
    expect(mocks.metricExporterCtor).toHaveBeenCalledWith({
      url: 'http://user:secret@localhost:4318/v1/metrics',
    });
    expect(mocks.metricReaderCtor).toHaveBeenCalledOnce();
    expect(mocks.httpInstrumentationCtor).toHaveBeenCalledOnce();
    expect(mocks.expressInstrumentationCtor).toHaveBeenCalledOnce();
    expect(mocks.pgInstrumentationCtor).toHaveBeenCalledOnce();
    expect(mocks.ioredisInstrumentationCtor).toHaveBeenCalledOnce();

    expect(mocks.nodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'orbitdesk-worker',
        metricReaders: [expect.any(Object)],
        instrumentations: expect.arrayContaining([
          expect.any(Object),
          expect.any(Object),
          expect.any(Object),
          expect.any(Object),
        ]),
      }),
    );

    const sdkConfig = mocks.nodeSdkCtor.mock.calls[0]?.[0] as {
      resource: { attributes: Record<string, unknown> };
    };
    expect(sdkConfig.resource.attributes['service.name']).toBe('orbitdesk-worker');
    expect(mocks.sdkStart).toHaveBeenCalledOnce();
    expect(infoSpy).toHaveBeenCalledWith(
      {
        serviceName: 'orbitdesk-worker',
        otlpEndpoint: 'http://localhost:4318',
      },
      'OpenTelemetry SDK started',
    );
  });

  it('makes shutdown idempotent and logs a warning without throwing on sdk.shutdown failure', async () => {
    const logger = createLogger({ level: 'silent' });
    const warnSpy = vi.spyOn(logger, 'warn');

    const handle = initTelemetry({
      serviceName: 'orbitdesk-api',
      otlpEndpoint: 'http://localhost:4318',
      logger,
    });

    await Promise.all([handle.shutdown(), handle.shutdown()]);
    expect(mocks.sdkShutdown).toHaveBeenCalledOnce();

    mocks.sdkShutdown.mockRejectedValueOnce(new Error('collector unreachable'));
    const failingHandle = initTelemetry({
      serviceName: 'orbitdesk-api',
      otlpEndpoint: 'http://localhost:4318',
      logger,
    });

    await expect(failingHandle.shutdown()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'OpenTelemetry SDK shutdown failed',
    );
  });

  it('correlates pino logs with active OpenTelemetry span traceId and spanId', () => {
    const storage = new AsyncLocalStorage<Context>();
    const manager: ContextManager = {
      active: () => storage.getStore() ?? ROOT_CONTEXT,
      with: (ctx, fn, thisArg, ...args) => storage.run(ctx, () => fn.apply(thisArg, args)),
      bind: (_ctx, target) => target,
      enable: () => manager,
      disable: () => {
        storage.disable();
        return manager;
      },
    };
    context.setGlobalContextManager(manager);

    let output = '';
    const logger = createLogger({
      destination: {
        write(chunk) {
          output += chunk;
        },
      },
    });

    const traceId = '0123456789abcdef0123456789abcdef';
    const spanId = '0123456789abcdef';
    const span = trace.wrapSpanContext({
      traceId,
      spanId,
      traceFlags: TraceFlags.SAMPLED,
    });

    context.with(trace.setSpan(context.active(), span), () => {
      logger.info('correlated log');
    });

    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(parsed.traceId).toBe(traceId);
    expect(parsed.spanId).toBe(spanId);
  });
});
