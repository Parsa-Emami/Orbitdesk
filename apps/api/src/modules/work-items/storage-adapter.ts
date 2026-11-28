import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { attachmentMimeTypeSchema, MAX_ATTACHMENT_BYTES } from '@orbitdesk/contracts';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ApiEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

export interface CreateUploadTargetInput {
  mimeType: string;
  byteSize: number;
}

export interface UploadTarget {
  uploadUrl: string;
  storageKey: string;
}

export interface ObjectStorageAdapter {
  readonly driver: 'stub' | 's3';
  createUploadTarget(storageKey: string, input: CreateUploadTargetInput): Promise<UploadTarget>;
  putObject(storageKey: string, data: Buffer): Promise<void>;
  getObject(storageKey: string): Promise<Buffer | null>;
  deleteObject(storageKey: string): Promise<void>;
}

const MAX_STORAGE_KEY_LENGTH = 200;
const VALID_STORAGE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class InvalidStorageKeyError extends Error {
  constructor(message = 'Invalid storage key.') {
    super(message);
    this.name = 'InvalidStorageKeyError';
  }
}

export function assertValidStorageKey(storageKey: string): string {
  if (
    storageKey.length === 0 ||
    storageKey.length > MAX_STORAGE_KEY_LENGTH ||
    storageKey.includes('\0') ||
    storageKey.includes('/') ||
    storageKey.includes('\\') ||
    storageKey.includes('..') ||
    !VALID_STORAGE_KEY_PATTERN.test(storageKey)
  ) {
    throw new InvalidStorageKeyError('Storage key contains invalid characters or path traversal.');
  }

  return storageKey;
}

function isEnoentError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}

export class LocalDiskStorageAdapter implements ObjectStorageAdapter {
  readonly driver = 'stub' as const;
  private readonly rootDir: string;

  constructor(baseDir: string) {
    this.rootDir = resolve(baseDir);
  }

  private resolveObjectPath(storageKey: string): string {
    assertValidStorageKey(storageKey);
    const target = resolve(this.rootDir, storageKey);
    const rel = relative(this.rootDir, target);

    if (
      rel === '' ||
      rel.startsWith('..') ||
      isAbsolute(rel) ||
      rel.includes('/') ||
      rel.includes('\\')
    ) {
      throw new InvalidStorageKeyError('Resolved storage path escapes storage root.');
    }

    return target;
  }

  async createUploadTarget(storageKey: string): Promise<UploadTarget> {
    this.resolveObjectPath(storageKey);
    return {
      uploadUrl: `/api/storage/stub/${storageKey}`,
      storageKey,
    };
  }

  async putObject(storageKey: string, data: Buffer): Promise<void> {
    const target = this.resolveObjectPath(storageKey);
    if (data.length === 0 || data.length > MAX_ATTACHMENT_BYTES) {
      throw new AppError({
        code: 'VALIDATION_ERROR',
        detail: `Attachment payload must be between 1 and ${MAX_ATTACHMENT_BYTES} bytes.`,
      });
    }

    await mkdir(this.rootDir, { recursive: true });
    const tempPath = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, data);
      await rename(tempPath, target);
    } catch (err) {
      await unlink(tempPath).catch(() => undefined);
      throw err;
    }
  }

  async getObject(storageKey: string): Promise<Buffer | null> {
    const target = this.resolveObjectPath(storageKey);
    try {
      return await readFile(target);
    } catch (err) {
      if (isEnoentError(err)) {
        return null;
      }
      throw err;
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    const target = this.resolveObjectPath(storageKey);
    try {
      await unlink(target);
    } catch (err) {
      if (isEnoentError(err)) {
        return;
      }
      throw err;
    }
  }
}

type S3StorageEnv = Pick<
  ApiEnv,
  | 'S3_BUCKET_NAME'
  | 'S3_REGION'
  | 'S3_ENDPOINT'
  | 'S3_FORCE_PATH_STYLE'
  | 'S3_ACCESS_KEY_ID'
  | 'S3_SECRET_ACCESS_KEY'
>;

function storageUnavailableError(): AppError {
  return new AppError({ code: 'DEPENDENCY_UNAVAILABLE', detail: 'Object storage is unavailable.' });
}

export class S3ObjectStorageAdapter implements ObjectStorageAdapter {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(env: S3StorageEnv) {
    if (!env.S3_BUCKET_NAME) throw new Error('S3_BUCKET_NAME is required for s3 storage');
    if ((env.S3_ACCESS_KEY_ID === undefined) !== (env.S3_SECRET_ACCESS_KEY === undefined)) {
      throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured together');
    }
    this.bucket = env.S3_BUCKET_NAME;
    this.client = new S3Client({
      region: env.S3_REGION,
      ...(env.S3_ENDPOINT === undefined ? {} : { endpoint: env.S3_ENDPOINT }),
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      // Browser PUTs have no SDK-generated checksum header or request body at signing time.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(env.S3_ACCESS_KEY_ID !== undefined && env.S3_SECRET_ACCESS_KEY !== undefined
        ? {
            credentials: {
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
  }

  async createUploadTarget(
    storageKey: string,
    input: CreateUploadTargetInput,
  ): Promise<UploadTarget> {
    assertValidStorageKey(storageKey);
    if (
      !attachmentMimeTypeSchema.safeParse(input.mimeType).success ||
      !Number.isInteger(input.byteSize) ||
      input.byteSize < 1 ||
      input.byteSize > MAX_ATTACHMENT_BYTES
    ) {
      throw new AppError({
        code: 'VALIDATION_ERROR',
        detail: 'Invalid attachment MIME type or byte size.',
      });
    }
    try {
      const uploadUrl = await getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
          ContentType: input.mimeType,
          ContentLength: input.byteSize,
        }),
        { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) },
      );
      return { uploadUrl, storageKey };
    } catch {
      throw storageUnavailableError();
    }
  }

  async putObject(storageKey: string, data: Buffer): Promise<void> {
    assertValidStorageKey(storageKey);
    if (data.length === 0 || data.length > MAX_ATTACHMENT_BYTES) {
      throw new AppError({ code: 'VALIDATION_ERROR', detail: 'Invalid attachment byte size.' });
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
          Body: data,
          ContentLength: data.length,
        }),
      );
    } catch {
      throw storageUnavailableError();
    }
  }

  async getObject(storageKey: string): Promise<Buffer | null> {
    assertValidStorageKey(storageKey);
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      );
      if (response.Body === undefined) throw storageUnavailableError();
      return Buffer.from(await response.Body.transformToByteArray());
    } catch (err) {
      if (typeof err === 'object' && err !== null) {
        if ('name' in err && err.name === 'NoSuchKey') return null;
        if (
          '$metadata' in err &&
          typeof err.$metadata === 'object' &&
          err.$metadata !== null &&
          'httpStatusCode' in err.$metadata &&
          err.$metadata.httpStatusCode === 404
        )
          return null;
      }
      throw storageUnavailableError();
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    assertValidStorageKey(storageKey);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: storageKey }));
    } catch {
      throw storageUnavailableError();
    }
  }
}
