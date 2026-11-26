import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { MAX_ATTACHMENT_BYTES } from '@orbitdesk/contracts';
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

export function createUnsupportedS3StorageAdapter(): ObjectStorageAdapter {
  const fail = (): never => {
    throw new AppError({
      code: 'DEPENDENCY_UNAVAILABLE',
      detail: 'S3 storage adapter is not configured.',
    });
  };

  return {
    driver: 's3',
    async createUploadTarget() {
      return fail();
    },
    async putObject() {
      return fail();
    },
    async getObject() {
      return fail();
    },
    async deleteObject() {
      return fail();
    },
  };
}
