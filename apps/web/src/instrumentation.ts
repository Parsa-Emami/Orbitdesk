/**
 * Registers opt-in OpenTelemetry Node.js tracing for the Next.js server runtime
 * when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const endpoint = process.env['OTEL_EXPORTER_OTLP_ENDPOINT']?.trim();
    if (endpoint === undefined || endpoint.length === 0) {
      return;
    }

    const [
      { NodeSDK },
      { OTLPTraceExporter },
      { HttpInstrumentation },
      { defaultResource, resourceFromAttributes },
    ] = await Promise.all([
      import('@opentelemetry/sdk-node'),
      import('@opentelemetry/exporter-trace-otlp-http'),
      import('@opentelemetry/instrumentation-http'),
      import('@opentelemetry/resources'),
    ]);

    const serviceName = process.env['OTEL_SERVICE_NAME']?.trim() || 'orbitdesk-web';
    const traceUrl = `${endpoint.replace(/\/+$/, '')}/v1/traces`;
    const resource = defaultResource().merge(
      resourceFromAttributes({ 'service.name': serviceName }),
    );
    const traceExporter = new OTLPTraceExporter({ url: traceUrl });

    const sdk = new NodeSDK({
      serviceName,
      resource,
      traceExporter,
      instrumentations: [new HttpInstrumentation()],
    });

    sdk.start();
  }
}
