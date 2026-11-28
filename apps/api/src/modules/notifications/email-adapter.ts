import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import nodemailer from 'nodemailer';
import type { ApiEnv } from '../../config/env.js';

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

export function createSesEmailAdapter(options: { region: string; from: string }): EmailAdapter {
  const client = new SESClient({ region: options.region });
  return {
    async send(message) {
      try {
        const result = await client.send(
          new SendEmailCommand({
            Source: options.from,
            Destination: { ToAddresses: [message.to] },
            Message: {
              Subject: { Data: message.subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: message.text, Charset: 'UTF-8' },
                ...(message.html === undefined
                  ? {}
                  : { Html: { Data: message.html, Charset: 'UTF-8' } }),
              },
            },
          }),
        );
        if (!result.MessageId) throw new Error('Missing SES message ID');
        return { messageId: result.MessageId, deliveredAt: new Date() };
      } catch {
        // Provider errors can contain credentials; keep them out of persisted retries and logs.
        throw new Error('SES email delivery failed');
      }
    },
  };
}

export function createEmailAdapterFromEnv(env: ApiEnv, logger?: Logger): EmailAdapter {
  switch (env.EMAIL_TRANSPORT) {
    case 'stub':
      return createStubEmailAdapter({ logger });
    case 'ses':
      if (!env.SES_FROM_EMAIL) throw new Error('SES_FROM_EMAIL is required for ses email');
      return createSesEmailAdapter({ region: env.S3_REGION, from: env.SES_FROM_EMAIL });
    case 'smtp':
      if (!env.SMTP_HOST || !env.SMTP_FROM)
        throw new Error('SMTP_HOST and SMTP_FROM are required for smtp email');
      return createSmtpEmailAdapter({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
        from: env.SMTP_FROM,
      });
    default:
      throw new Error('Unsupported email transport');
  }
}

export function createSmtpEmailAdapter(options: {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  user?: string | undefined;
  pass?: string | undefined;
}): EmailAdapter {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    ...(options.user === undefined ? {} : { auth: { user: options.user, pass: options.pass } }),
  });
  return {
    async send(message) {
      try {
        const result = await transport.sendMail({
          from: options.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
          ...(message.html === undefined ? {} : { html: message.html }),
        });
        if (!result.messageId) throw new Error('Missing SMTP message ID');
        return { messageId: result.messageId, deliveredAt: new Date() };
      } catch {
        // Provider errors can contain credentials; keep them out of persisted retries and logs.
        throw new Error('SMTP email delivery failed');
      }
    },
  };
}
