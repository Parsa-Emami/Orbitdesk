import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const mergedResource = { kind: 'merged-resource' };
  const baseResource = {
    merge: vi.fn(() => mergedResource),
  };

  return {
    nodeSdkCtor: vi.fn(),
    sdkStart: vi.fn(),
    traceExporterCtor: vi.fn(),
    httpInstrumentationCtor: vi.fn(),
    defaultResource: vi.fn(() => baseResource),
    resourceFromAttributes: vi.fn((attrs: Record<string, string>) => ({ attrs })),
    mergedResource,
  };
});

vi.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: class MockNodeSDK {
    constructor(config: unknown) {
      mocks.nodeSdkCtor(config);
    }

    start(): void {
      mocks.sdkStart();
    }
  },
}));

vi.mock('@opentelemetry/exporter-trace-otlp-http', () => ({
  OTLPTraceExporter: function MockOTLPTraceExporter(config: unknown) {
    mocks.traceExporterCtor(config);
  },
}));

vi.mock('@opentelemetry/instrumentation-http', () => ({
  HttpInstrumentation: function MockHttpInstrumentation() {
    mocks.httpInstrumentationCtor();
  },
}));

vi.mock('@opentelemetry/resources', () => ({
  defaultResource: mocks.defaultResource,
  resourceFromAttributes: mocks.resourceFromAttributes,
}));

import { register } from './instrumentation.js';

describe('apps/web instrumentation register()', () => {
  let originalNextRuntime: string | undefined;
  let originalOtlpEndpoint: string | undefined;
  let originalServiceName: string | undefined;

  function restoreEnvVar(key: string, value: string | undefined): void {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    originalNextRuntime = process.env['NEXT_RUNTIME'];
    originalOtlpEndpoint = process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
    originalServiceName = process.env['OTEL_SERVICE_NAME'];
  });

  afterEach(() => {
    restoreEnvVar('NEXT_RUNTIME', originalNextRuntime);
    restoreEnvVar('OTEL_EXPORTER_OTLP_ENDPOINT', originalOtlpEndpoint);
    restoreEnvVar('OTEL_SERVICE_NAME', originalServiceName);
  });

  it('is a no-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset or blank', async () => {
    process.env['NEXT_RUNTIME'] = 'nodejs';
    Reflect.deleteProperty(process.env, 'OTEL_EXPORTER_OTLP_ENDPOINT');
    await register();

    process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] = '   ';
    await register();

    expect(mocks.nodeSdkCtor).not.toHaveBeenCalled();
    expect(mocks.traceExporterCtor).not.toHaveBeenCalled();
    expect(mocks.httpInstrumentationCtor).not.toHaveBeenCalled();
    expect(mocks.sdkStart).not.toHaveBeenCalled();
  });

  it('is a no-op on non-nodejs runtimes', async () => {
    process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] = 'http://localhost:4318';

    process.env['NEXT_RUNTIME'] = 'edge';
    await register();

    Reflect.deleteProperty(process.env, 'NEXT_RUNTIME');
    await register();

    expect(mocks.nodeSdkCtor).not.toHaveBeenCalled();
    expect(mocks.traceExporterCtor).not.toHaveBeenCalled();
    expect(mocks.httpInstrumentationCtor).not.toHaveBeenCalled();
    expect(mocks.sdkStart).not.toHaveBeenCalled();
  });

  it('initializes OTLP/HTTP trace export on nodejs with default service name', async () => {
    process.env['NEXT_RUNTIME'] = 'nodejs';
    process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] = 'http://localhost:4318/';
    Reflect.deleteProperty(process.env, 'OTEL_SERVICE_NAME');

    await register();

    expect(mocks.resourceFromAttributes).toHaveBeenCalledWith({
      'service.name': 'orbitdesk-web',
    });
    expect(mocks.traceExporterCtor).toHaveBeenCalledWith({
      url: 'http://localhost:4318/v1/traces',
    });
    expect(mocks.httpInstrumentationCtor).toHaveBeenCalledOnce();
    expect(mocks.nodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'orbitdesk-web',
        resource: mocks.mergedResource,
        instrumentations: [expect.any(Object)],
      }),
    );
    expect(mocks.sdkStart).toHaveBeenCalledOnce();
  });

  it('falls back to orbitdesk-web when OTEL_SERVICE_NAME is blank and trims explicit service name', async () => {
    process.env['NEXT_RUNTIME'] = 'nodejs';
    process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] = 'http://localhost:4318/';
    process.env['OTEL_SERVICE_NAME'] = '   ';

    await register();

    expect(mocks.resourceFromAttributes).toHaveBeenCalledWith({
      'service.name': 'orbitdesk-web',
    });
    expect(mocks.nodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'orbitdesk-web',
      }),
    );

    vi.clearAllMocks();
    process.env['OTEL_SERVICE_NAME'] = ' custom-web ';

    await register();

    expect(mocks.resourceFromAttributes).toHaveBeenCalledWith({
      'service.name': 'custom-web',
    });
    expect(mocks.nodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'custom-web',
      }),
    );
    expect(mocks.sdkStart).toHaveBeenCalledOnce();
  });
});
