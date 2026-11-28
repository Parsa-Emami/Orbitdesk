import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../config/env.js';
import {
  createEmailAdapterFromEnv,
  createSesEmailAdapter,
  createSmtpEmailAdapter,
} from './email-adapter.js';

const sdk = vi.hoisted(() => ({ send: vi.fn(), client: vi.fn() }));
vi.mock('@aws-sdk/client-ses', () => ({
  SESClient: class {
    constructor(options: unknown) {
      sdk.client(options);
    }
    send = sdk.send;
  },
  SendEmailCommand: class {
    constructor(public input: unknown) {}
  },
}));
const message = {
  to: 'member@example.com',
  subject: 'Request approved',
  text: 'Approved',
  idempotencyKey: 'event-1',
};
const env = (extra: Record<string, string>) =>
  parseEnv({
    DATABASE_URL: 'postgresql://localhost/test',
    REDIS_URL: 'redis://localhost',
    ...extra,
  });

beforeEach(() => {
  vi.clearAllMocks();
  sdk.send.mockResolvedValue({ MessageId: 'ses-123' });
});

describe('SES email adapter', () => {
  it('maps the sender, recipient and UTF-8 content and returns the provider receipt', async () => {
    const adapter = createSesEmailAdapter({ region: 'eu-west-1', from: 'sender@example.com' });
    const before = Date.now();
    const result = await adapter.send(message);
    expect(sdk.client).toHaveBeenCalledWith({ region: 'eu-west-1' });
    expect(sdk.send.mock.calls[0]?.[0].input).toEqual({
      Source: 'sender@example.com',
      Destination: { ToAddresses: ['member@example.com'] },
      Message: {
        Subject: { Data: 'Request approved', Charset: 'UTF-8' },
        Body: { Text: { Data: 'Approved', Charset: 'UTF-8' } },
      },
    });
    expect(result.messageId).toBe('ses-123');
    expect(result.deliveredAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(result.deliveredAt.getTime()).toBeLessThanOrEqual(Date.now());
  });
  it('selects SES from validated environment', async () => {
    await createEmailAdapterFromEnv(
      env({ EMAIL_TRANSPORT: 'ses', SES_FROM_EMAIL: 'sender@example.com' }),
    ).send(message);
    expect(sdk.send).toHaveBeenCalledOnce();
  });
});

const smtp = vi.hoisted(() => ({ sendMail: vi.fn(), createTransport: vi.fn() }));
vi.mock('nodemailer', () => ({ default: { createTransport: smtp.createTransport } }));
beforeEach(() => {
  smtp.createTransport.mockReturnValue({ sendMail: smtp.sendMail });
  smtp.sendMail.mockResolvedValue({ messageId: 'smtp-123' });
});

describe('SMTP email adapter', () => {
  it('uses configured transport and maps message content without sending metadata', async () => {
    const adapter = createSmtpEmailAdapter({
      host: 'mail.example.com',
      port: 465,
      secure: true,
      user: 'synthetic-user',
      pass: 'synthetic-password',
      from: 'sender@example.com',
    });
    const result = await adapter.send({ ...message, html: '<p>Approved</p>' });
    expect(smtp.createTransport).toHaveBeenCalledWith({
      host: 'mail.example.com',
      port: 465,
      secure: true,
      auth: { user: 'synthetic-user', pass: 'synthetic-password' },
    });
    expect(smtp.sendMail).toHaveBeenCalledWith({
      from: 'sender@example.com',
      to: 'member@example.com',
      subject: 'Request approved',
      text: 'Approved',
      html: '<p>Approved</p>',
    });
    expect(result.messageId).toBe('smtp-123');
    expect(result.deliveredAt).toBeInstanceOf(Date);
  });
});

it('maps optional SES HTML without leaking application metadata', async () => {
  await createSesEmailAdapter({ region: 'us-east-1', from: 'sender@example.com' }).send({
    ...message,
    html: '<p>Approved</p>',
    metadata: { workspaceId: 'workspace-1' },
  });
  expect(sdk.send.mock.calls[0]?.[0].input.Message.Body.Html).toEqual({
    Data: '<p>Approved</p>',
    Charset: 'UTF-8',
  });
  expect(sdk.send.mock.calls[0]?.[0].input).not.toHaveProperty('metadata');
});
it('sends SMTP without authentication or HTML when unset', async () => {
  await createEmailAdapterFromEnv(
    env({
      EMAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'localhost',
      SMTP_FROM: 'sender@example.com',
      SMTP_PORT: '1025',
    }),
  ).send(message);
  expect(smtp.createTransport).toHaveBeenCalledWith({
    host: 'localhost',
    port: 1025,
    secure: false,
  });
  expect(smtp.sendMail).toHaveBeenCalledWith({
    from: 'sender@example.com',
    to: 'member@example.com',
    subject: 'Request approved',
    text: 'Approved',
  });
});
it('preserves the stub transport', async () => {
  const result = await createEmailAdapterFromEnv(env({})).send(message);
  expect(result.messageId).toMatch(/^stub_/);
  expect(smtp.sendMail).not.toHaveBeenCalled();
  expect(sdk.send).not.toHaveBeenCalled();
});
it('does not fall back to stub on incomplete provider configuration', () => {
  const valid = env({});
  expect(() => createEmailAdapterFromEnv({ ...valid, EMAIL_TRANSPORT: 'ses' })).toThrow(
    'SES_FROM_EMAIL',
  );
  expect(() => createEmailAdapterFromEnv({ ...valid, EMAIL_TRANSPORT: 'smtp' })).toThrow(
    'SMTP_HOST',
  );
});

for (const provider of ['SES', 'SMTP'] as const) {
  const makeAdapter = () =>
    provider === 'SES'
      ? createSesEmailAdapter({ region: 'us-east-1', from: 'sender@example.com' })
      : createSmtpEmailAdapter({
          host: 'localhost',
          port: 1025,
          secure: false,
          from: 'sender@example.com',
        });
  const sendMock = () => (provider === 'SES' ? sdk.send : smtp.sendMail);
  it.each([undefined, ''])(`${provider} rejects missing provider ID (%s)`, async (id) => {
    sendMock().mockResolvedValue(provider === 'SES' ? { MessageId: id } : { messageId: id });
    await expect(makeAdapter().send(message)).rejects.toThrow(`${provider} email delivery failed`);
  });
  it(`${provider} strips credential-bearing external errors, stacks and causes while preserving rejection`, async () => {
    const unsafe = Object.assign(
      new Error('synthetic-provider-password', { cause: new Error('synthetic-cause') }),
      { auth: { pass: 'synthetic-pass' } },
    );
    sendMock().mockRejectedValue(unsafe);
    const adapter = makeAdapter();
    const error: unknown = await adapter.send(message).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`${provider} email delivery failed`);
    expect((error as Error).stack).not.toContain('synthetic-');
    expect((error as Error).cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('synthetic-');
    sendMock().mockResolvedValue(
      provider === 'SES' ? { MessageId: 'retry-123' } : { messageId: 'retry-123' },
    );
    await expect(adapter.send(message)).resolves.toMatchObject({ messageId: 'retry-123' });
  });
}
