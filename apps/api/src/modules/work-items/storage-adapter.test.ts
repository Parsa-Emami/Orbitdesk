import {
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { MAX_ATTACHMENT_BYTES } from '@orbitdesk/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { InvalidStorageKeyError, S3ObjectStorageAdapter } from './storage-adapter.js';

const storageEnv = parseEnv({
  DATABASE_URL: 'postgresql://localhost/test',
  REDIS_URL: 'redis://localhost',
  STORAGE_DRIVER: 's3',
  S3_BUCKET_NAME: 'attachments',
  S3_ENDPOINT: 'http://localhost:19000',
  S3_FORCE_PATH_STYLE: 'true',
  S3_ACCESS_KEY_ID: 'synthetic-access-key',
  S3_SECRET_ACCESS_KEY: 'synthetic-secret-key',
});

afterEach(() => vi.restoreAllMocks());

describe('S3-compatible object storage', () => {
  it('signs a five-minute PUT for the configured endpoint, bucket, MIME and exact byte length', async () => {
    const adapter = new S3ObjectStorageAdapter(storageEnv);
    const target = await adapter.createUploadTarget('workspace_work-item_attachment', {
      mimeType: 'text/plain',
      byteSize: 5,
    });
    const url = new URL(target.uploadUrl);
    expect(target.storageKey).toBe('workspace_work-item_attachment');
    expect(url.origin).toBe('http://localhost:19000');
    expect(url.pathname).toBe('/attachments/workspace_work-item_attachment');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual([
      'content-length',
      'content-type',
      'host',
    ]);
    expect(url.searchParams.has('x-amz-checksum-crc32')).toBe(false);
  });

  it('reads provider bytes and writes/deletes only the configured bucket and validated key', async () => {
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(async () => ({ $metadata: {} }));
    send.mockImplementationOnce(async () => ({
      Body: { transformToByteArray: async () => new Uint8Array([65, 66]) },
    }));
    const adapter = new S3ObjectStorageAdapter(storageEnv);
    expect(await adapter.getObject('valid-key')).toEqual(Buffer.from('AB'));
    await adapter.putObject('valid-key', Buffer.from('AB'));
    await adapter.deleteObject('valid-key');
    const commands = send.mock.calls.map(([command]) => command);
    expect(commands[0]).toBeInstanceOf(GetObjectCommand);
    expect(commands[1]).toBeInstanceOf(PutObjectCommand);
    expect(commands[2]).toBeInstanceOf(DeleteObjectCommand);
    expect(commands.map((command) => command.input)).toEqual([
      { Bucket: 'attachments', Key: 'valid-key' },
      { Bucket: 'attachments', Key: 'valid-key', Body: Buffer.from('AB'), ContentLength: 2 },
      { Bucket: 'attachments', Key: 'valid-key' },
    ]);
  });

  it.each([{ name: 'NoSuchKey' }, { $metadata: { httpStatusCode: 404 } }])(
    'returns null only for missing objects (%j)',
    async (failure) => {
      vi.spyOn(S3Client.prototype, 'send').mockRejectedValue(failure);
      expect(await new S3ObjectStorageAdapter(storageEnv).getObject('valid-key')).toBeNull();
    },
  );

  it('keeps credential-bearing provider and stream failures out of observable errors', async () => {
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockRejectedValue(new Error('synthetic-secret'));
    const adapter = new S3ObjectStorageAdapter(storageEnv);
    for (const action of [
      () => adapter.getObject('key'),
      () => adapter.putObject('key', Buffer.from('x')),
      () => adapter.deleteObject('key'),
    ]) {
      const failure: unknown = await action().catch((err: unknown) => err);
      expect(failure).toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'Object storage is unavailable.',
      });
      expect(failure).not.toHaveProperty('cause');
      expect(String(failure)).not.toContain('synthetic-secret');
    }
    send.mockImplementationOnce(async () => ({
      Body: {
        transformToByteArray: async () => {
          throw new Error('synthetic-secret');
        },
      },
    }));
    await expect(adapter.getObject('key')).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it.each(['', '../key', 'a/b', 'a\\b', 'a..b', '\0key', 'a'.repeat(201)])(
    'rejects invalid key %j for every operation',
    async (key) => {
      const send = vi.spyOn(S3Client.prototype, 'send');
      const adapter = new S3ObjectStorageAdapter(storageEnv);
      for (const action of [
        () => adapter.createUploadTarget(key, { mimeType: 'text/plain', byteSize: 1 }),
        () => adapter.getObject(key),
        () => adapter.putObject(key, Buffer.from('x')),
        () => adapter.deleteObject(key),
      ]) {
        await expect(action()).rejects.toBeInstanceOf(InvalidStorageKeyError);
      }
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([0, -1, 1.5, NaN, MAX_ATTACHMENT_BYTES + 1])(
    'rejects invalid declared byte size %s',
    async (byteSize) => {
      await expect(
        new S3ObjectStorageAdapter(storageEnv).createUploadTarget('key', {
          mimeType: 'text/plain',
          byteSize,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    },
  );

  it('rejects unapproved MIME types and empty or oversized PUTs before storage I/O', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send');
    const adapter = new S3ObjectStorageAdapter(storageEnv);
    await expect(
      adapter.createUploadTarget('key', { mimeType: 'text/html', byteSize: 1 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    for (const size of [0, MAX_ATTACHMENT_BYTES + 1]) {
      await expect(adapter.putObject('key', Buffer.alloc(size))).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each([1, MAX_ATTACHMENT_BYTES])('accepts declared size boundary %s', async (byteSize) => {
    await expect(
      new S3ObjectStorageAdapter(storageEnv).createUploadTarget('key', {
        mimeType: 'application/pdf',
        byteSize,
      }),
    ).resolves.toMatchObject({ storageKey: 'key' });
  });

  it('supports native AWS endpoints and leaves credentials optional for IAM roles', async () => {
    const env = { ...storageEnv, S3_ENDPOINT: undefined, S3_FORCE_PATH_STYLE: false };
    const target = await new S3ObjectStorageAdapter(env).createUploadTarget('key', {
      mimeType: 'text/plain',
      byteSize: 1,
    });
    expect(new URL(target.uploadUrl).hostname).toBe('attachments.s3.us-east-1.amazonaws.com');
    expect(
      () =>
        new S3ObjectStorageAdapter({
          ...env,
          S3_ACCESS_KEY_ID: undefined,
          S3_SECRET_ACCESS_KEY: undefined,
        }),
    ).not.toThrow();
  });

  it('rejects missing bucket or partial static credentials at startup', () => {
    expect(() => new S3ObjectStorageAdapter({ ...storageEnv, S3_BUCKET_NAME: undefined })).toThrow(
      'S3_BUCKET_NAME',
    );
    for (const field of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
      expect(() => new S3ObjectStorageAdapter({ ...storageEnv, [field]: undefined })).toThrow(
        'configured together',
      );
    }
  });

  it('does not confuse denied access or an invalid provider response with a missing object', async () => {
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockRejectedValue({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });
    const adapter = new S3ObjectStorageAdapter(storageEnv);
    await expect(adapter.getObject('key')).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
    send.mockImplementationOnce(async () => ({}));
    await expect(adapter.getObject('key')).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
