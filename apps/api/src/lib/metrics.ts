import { metrics, type Counter, type Histogram, type MeterProvider } from '@opentelemetry/api';

export const ORBITDESK_METER_NAME = 'orbitdesk';
export const CROSS_WORKSPACE_DENIALS_METRIC = 'orbitdesk_cross_workspace_denials_total';
export const OUTBOX_PENDING_AGE_METRIC = 'orbitdesk_outbox_pending_age_seconds';
export const NOTIFICATION_RETRY_METRIC = 'orbitdesk_notification_retry_total';

export type OutboxPendingAgePhase = 'poll' | 'delivery';

interface OrbitdeskMetricInstruments {
  crossWorkspaceDenials: Counter;
  outboxPendingAgeSeconds: Histogram;
  notificationRetries: Counter;
}

const instrumentsByProvider = new WeakMap<MeterProvider, OrbitdeskMetricInstruments>();

function getInstruments(): OrbitdeskMetricInstruments {
  const provider = metrics.getMeterProvider();
  const cached = instrumentsByProvider.get(provider);
  if (cached !== undefined) {
    return cached;
  }

  const meter = provider.getMeter(ORBITDESK_METER_NAME);
  const instruments: OrbitdeskMetricInstruments = {
    crossWorkspaceDenials: meter.createCounter(CROSS_WORKSPACE_DENIALS_METRIC, {
      description: 'Total cross-workspace access denials (403 WORKSPACE_ACCESS_DENIED)',
    }),
    outboxPendingAgeSeconds: meter.createHistogram(OUTBOX_PENDING_AGE_METRIC, {
      description: 'Age in seconds of pending or newly delivered outbox events',
      unit: 's',
    }),
    notificationRetries: meter.createCounter(NOTIFICATION_RETRY_METRIC, {
      description: 'Total retry attempts for outbox notification delivery or relay',
    }),
  };

  instrumentsByProvider.set(provider, instruments);
  return instruments;
}

export function recordCrossWorkspaceDenial(): void {
  getInstruments().crossWorkspaceDenials.add(1, {
    code: 'WORKSPACE_ACCESS_DENIED',
  });
}

export function recordOutboxPendingAgeSeconds(
  ageSeconds: number,
  attributes?: { phase: OutboxPendingAgePhase },
): void {
  if (!Number.isFinite(ageSeconds)) {
    return;
  }

  const clampedAge = Math.max(0, ageSeconds);
  const histogram = getInstruments().outboxPendingAgeSeconds;
  if (attributes !== undefined) {
    histogram.record(clampedAge, { phase: attributes.phase });
    return;
  }
  histogram.record(clampedAge);
}

export function recordNotificationRetry(attributes?: { eventType?: string }): void {
  const counter = getInstruments().notificationRetries;
  if (attributes?.eventType !== undefined) {
    counter.add(1, { eventType: attributes.eventType });
    return;
  }
  counter.add(1);
}
