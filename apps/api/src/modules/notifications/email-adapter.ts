import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
  idempotencyKey: string;
  metadata?: Record<string, unknown> | undefined;
}

export interface EmailDeliveryResult {
  messageId: string;
  deliveredAt: Date;
}

export interface EmailAdapter {
  send(message: EmailMessage): Promise<EmailDeliveryResult>;
}

export interface RecordedEmailDelivery extends EmailDeliveryResult {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
  idempotencyKey: string;
  metadata?: Record<string, unknown> | undefined;
}

export interface StubEmailAdapter extends EmailAdapter {
  readonly deliveries: readonly RecordedEmailDelivery[];
  clear(): void;
}

export interface CreateStubEmailAdapterOptions {
  logger?: Logger | undefined;
  onSend?: ((message: EmailMessage) => Promise<void> | void) | undefined;
}

export function createStubEmailAdapter(
  options: CreateStubEmailAdapterOptions = {},
): StubEmailAdapter {
  const deliveries: RecordedEmailDelivery[] = [];

  return {
    get deliveries(): readonly RecordedEmailDelivery[] {
      return deliveries;
    },
    clear(): void {
      deliveries.length = 0;
    },
    async send(message: EmailMessage): Promise<EmailDeliveryResult> {
      if (options.onSend !== undefined) {
        await options.onSend(message);
      }

      const messageId = `stub_${randomUUID()}`;
      const deliveredAt = new Date();

      deliveries.push({
        messageId,
        deliveredAt,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        idempotencyKey: message.idempotencyKey,
        metadata: message.metadata,
      });

      options.logger?.info(
        {
          messageId,
          to: message.to,
          subject: message.subject,
          idempotencyKey: message.idempotencyKey,
        },
        'stub email delivered',
      );

      return { messageId, deliveredAt };
    },
  };
}
