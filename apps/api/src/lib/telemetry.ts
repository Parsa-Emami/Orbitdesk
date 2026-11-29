import { resourceFromAttributes, defaultResource } from '@opentelemetry/resources';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import type { Logger } from 'pino';

export interface InitTelemetryOptions {
  serviceName: string;
  otlpEndpoint?: string | undefined;
  logger?: Logger | undefined;
}

export interface TelemetryHandle {
  readonly enabled: boolean;
  shutdown: () => Promise<void>;
}

function buildOtlpSignalUrl(baseEndpoint: string, signalPath: 'v1/traces' | 'v1/metrics'): string {
  return `${baseEndpoint.replace(/\/+$/, '')}/${signalPath}`;
}

function sanitizeEndpointForLog(rawEndpoint: string): string {
  try {
    const parsed = new URL(rawEndpoint);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '[invalid-url]';
  }
}

export function initTelemetry(options: InitTelemetryOptions): TelemetryHandle {
  const endpoint = options.otlpEndpoint?.trim();

  if (endpoint === undefined || endpoint.length === 0) {
    options.logger?.debug(
      { serviceName: options.serviceName },
      'OpenTelemetry disabled (OTEL_EXPORTER_OTLP_ENDPOINT unset)',
    );
    return {
      enabled: false,
      async shutdown(): Promise<void> {},
    };
  }

  const resource = defaultResource().merge(
    resourceFromAttributes({ 'service.name': options.serviceName }),
  );
  const traceExporter = new OTLPTraceExporter({
    url: buildOtlpSignalUrl(endpoint, 'v1/traces'),
  });
  const metricReader = new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter({
      url: buildOtlpSignalUrl(endpoint, 'v1/metrics'),
    }),
  });
  const instrumentations = [
    new HttpInstrumentation(),
    new ExpressInstrumentation(),
    new PgInstrumentation(),
    new IORedisInstrumentation(),
  ];

  const sdk = new NodeSDK({
    serviceName: options.serviceName,
    resource,
    traceExporter,
    metricReaders: [metricReader],
    instrumentations,
  });

  sdk.start();
  options.logger?.info(
    {
      serviceName: options.serviceName,
      otlpEndpoint: sanitizeEndpointForLog(endpoint),
    },
    'OpenTelemetry SDK started',
  );

  let shutdownPromise: Promise<void> | null = null;

  return {
    enabled: true,
    shutdown(): Promise<void> {
      if (shutdownPromise !== null) {
        return shutdownPromise;
      }

      shutdownPromise = (async () => {
        try {
          await sdk.shutdown();
        } catch (err) {
          options.logger?.warn({ err }, 'OpenTelemetry SDK shutdown failed');
        }
      })();

      return shutdownPromise;
    },
  };
}
