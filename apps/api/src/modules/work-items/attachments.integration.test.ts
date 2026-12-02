import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_ATTACHMENT_BYTES,
  apiSuccessEnvelopeSchema,
  authSuccessEnvelopeSchema,
  createAttachmentSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  problemDetailsSchema,
  workItemDetailSuccessEnvelopeSchema,
} from '@orbitdesk/contracts';
import request from 'supertest';
import { S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z, ZodError } from 'zod';
import { createApp } from '../../app.js';
import { parseEnv } from '../../config/env.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../middleware/workspace-guard.js';
import { createAuthRouter } from '../identity/auth.routes.js';
import { createAuthService } from '../identity/auth.service.js';
import { createWorkspaceRouter } from '../identity/workspace.routes.js';
import { createWorkspaceService } from '../identity/workspace.service.js';
import { createApprovalsService } from './approvals.service.js';
import { createAttachmentsService } from './attachments.service.js';
import { createCommentsService } from './comments.service.js';
import {
  S3ObjectStorageAdapter,
  InvalidStorageKeyError,
  LocalDiskStorageAdapter,
} from './storage-adapter.js';
import { createStubStorageRouter, createWorkItemsRouter } from './work-items.routes.js';
import { createWorkItemsService } from './work-items.service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;
const ALLOWED_ORIGIN = 'http://localhost:3000';

const stubUploadSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  z.object({
    storageKey: z.string().min(1),
    byteSize: z.number().int().positive(),
    checksumSha256: z.string().length(64),
  }),
);

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader !== undefined
      ? [setCookieHeader]
      : [];
  const prefix = `${cookieName}=`;
  const rawHeader = cookies.find((c) => c.startsWith(prefix));
  if (rawHeader === undefined) {
    throw new Error(`Expected Set-Cookie header starting with ${prefix}`);
  }
  return rawHeader.split(';')[0] ?? '';
}

describe('parseEnv storage and API docs configuration', () => {
  const baseEnv = {
    DATABASE_URL: 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk',
    REDIS_URL: 'redis://127.0.0.1:6379',
  };

  it('defaults STORAGE_DRIVER, LOCAL_STORAGE_DIR, and ENABLE_API_DOCS in development and test', () => {
    const dev = parseEnv({ ...baseEnv, NODE_ENV: 'development' });
    expect(dev.STORAGE_DRIVER).toBe('stub');
    expect(dev.LOCAL_STORAGE_DIR).toBe('./tmp/uploads');
    expect(dev.ENABLE_API_DOCS).toBe(true);

    const testEnv = parseEnv({ ...baseEnv, NODE_ENV: 'test' });
    expect(testEnv.STORAGE_DRIVER).toBe('stub');
    expect(testEnv.LOCAL_STORAGE_DIR).toBe('./tmp/uploads');
    expect(testEnv.ENABLE_API_DOCS).toBe(true);
  });

  it('defaults ENABLE_API_DOCS to false in production and parses explicit boolean strings strictly', () => {
    const prodSecret = 'prod-unique-random-secret-at-least-32-bytes-long';
    const prod = parseEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      SESSION_COOKIE_SECRET: prodSecret,
    });
    expect(prod.ENABLE_API_DOCS).toBe(false);

    const prodEnabled = parseEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      SESSION_COOKIE_SECRET: prodSecret,
      ENABLE_API_DOCS: 'true',
    });
    expect(prodEnabled.ENABLE_API_DOCS).toBe(true);

    const devDisabled = parseEnv({ ...baseEnv, NODE_ENV: 'development', ENABLE_API_DOCS: 'false' });
    expect(devDisabled.ENABLE_API_DOCS).toBe(false);

    expect(() => parseEnv({ ...baseEnv, NODE_ENV: 'development', ENABLE_API_DOCS: 'yes' })).toThrow(
      ZodError,
    );
  });
});

describe('attachments API, local disk storage adapter, and security boundaries integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;
  let storageDir: string;

  function buildTestApp(options: { storageDriver?: 'stub' | 's3' } = {}) {
    const storageDriver = options.storageDriver ?? 'stub';
    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });
    const workspaceService = createWorkspaceService({
      db: dbClient.db,
    });
    const workItemsService = createWorkItemsService({
      db: dbClient.db,
    });
    const approvalsService = createApprovalsService({
      db: dbClient.db,
    });
    const commentsService = createCommentsService({
      db: dbClient.db,
    });
    const storageAdapter =
      storageDriver === 'stub'
        ? new LocalDiskStorageAdapter(storageDir)
        : new S3ObjectStorageAdapter({
            S3_BUCKET_NAME: 'attachments',
            S3_REGION: 'us-east-1',
            S3_ENDPOINT: 'http://localhost:19000',
            S3_FORCE_PATH_STYLE: true,
            S3_ACCESS_KEY_ID: 'synthetic-key',
            S3_SECRET_ACCESS_KEY: 'synthetic-secret',
          });
    const attachmentsService = createAttachmentsService({
      db: dbClient.db,
      storageAdapter,
    });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({
      db: dbClient.db,
    });

    return createApp({
      logger: createLogger({ level: 'silent', service: 'orbitdesk-api-test' }),
      allowedOrigins: [ALLOWED_ORIGIN],
      health: {
        checkPostgres: dbClient.checkHealth,
        checkRedis: async () => true,
      },
      registerRoutes: (expressApp) => {
        expressApp.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession,
            cookieName: COOKIE_NAME,
            sessionTtlHours: SESSION_TTL_HOURS,
            isProduction: false,
          }),
        );

        expressApp.use(
          '/api/workspaces',
          createWorkspaceRouter({
            workspaceService,
            requireSession,
            requireWorkspaceMember,
            registerWorkspaceRoutes: (scopedRouter) => {
              scopedRouter.use(
                '/work-items',
                createWorkItemsRouter({
                  workItemsService,
                  approvalsService,
                  commentsService,
                  attachmentsService,
                }),
              );
            },
          }),
        );

        if (storageDriver === 'stub') {
          expressApp.use(
            '/api/storage/stub',
            createStubStorageRouter({
              attachmentsService,
              requireSession,
            }),
          );
        }
      },
    });
  }

  async function registerUser(
    app: ReturnType<typeof buildTestApp>,
    email: string,
    displayName: string,
  ): Promise<{ userId: string; cookie: string }> {
    const res = await request(app).post('/api/auth/register').set('Origin', ALLOWED_ORIGIN).send({
      email,
      password: 'Correct-Horse-Battery-2026!',
      displayName,
    });
    expect(res.status).toBe(201);
    const cookie = extractSessionCookie(res.headers['set-cookie'], COOKIE_NAME);

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(200);
    const parsedMe = authSuccessEnvelopeSchema.parse(meRes.body);
    return { userId: parsedMe.data.user.id, cookie };
  }

  async function createWorkspace(
    app: ReturnType<typeof buildTestApp>,
    ownerCookie: string,
    slug: string,
    name: string,
  ): Promise<string> {
    const res = await request(app)
      .post('/api/workspaces')
      .set('Cookie', ownerCookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ slug, name });
    expect(res.status).toBe(201);
    return createWorkspaceSuccessEnvelopeSchema.parse(res.body).data.workspace.id;
  }

  async function createWorkItem(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    workspaceId: string,
    title: string,
  ): Promise<string> {
    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title });
    expect(res.status).toBe(201);
    return createWorkItemSuccessEnvelopeSchema.parse(res.body).data.workItem.id;
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
    storageDir = await mkdtemp(join(tmpdir(), 'orbitdesk-attachments-'));
  });

  afterAll(async () => {
    await rm(storageDir, { recursive: true, force: true });
    await dbClient.close();
  });

  afterEach(() => vi.restoreAllMocks());

  it('registers S3 upload targets and protects downloads before accessing the object store', async () => {
    const app = buildTestApp({ storageDriver: 's3' });
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `att-s3-${suffix}@example.com`, 'S3 Owner');
    const outsider = await registerUser(
      app,
      `att-s3-other-${suffix}@example.com`,
      'Other Workspace Owner',
    );
    const workspaceId = await createWorkspace(
      app,
      owner.cookie,
      `att-s3-${suffix}`,
      'S3 Workspace',
    );
    await createWorkspace(app, outsider.cookie, `att-s3-other-${suffix}`, 'Other Workspace');
    const workItemId = await createWorkItem(app, owner.cookie, workspaceId, 'S3 attachment');
    const response = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ fileName: 'hello.txt', mimeType: 'text/plain', byteSize: 5 });
    expect(response.status).toBe(201);
    const registered = createAttachmentSuccessEnvelopeSchema.parse(response.body).data;
    expect(new URL(registered.uploadUrl).pathname).toBe(`/attachments/${registered.storageKey}`);
    const download = `/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments/${registered.attachment.id}/download`;
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation(async () => ({
      Body: { transformToByteArray: async () => Buffer.from('hello') },
    }));
    expect((await request(app).get(download)).status).toBe(401);
    expect((await request(app).get(download).set('Cookie', outsider.cookie)).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    const success = await request(app).get(download).set('Cookie', owner.cookie);
    expect(success.status).toBe(200);
    expect(success.text).toBe('hello');
    expect(success.headers['content-disposition']).toContain('attachment;');
    send.mockRejectedValueOnce({ name: 'NoSuchKey' });
    expect((await request(app).get(download).set('Cookie', owner.cookie)).status).toBe(404);
    send.mockRejectedValueOnce(new Error('synthetic-private-provider-error'));
    const unavailable = await request(app).get(download).set('Cookie', owner.cookie);
    expect(unavailable.status).toBe(503);
    expect(unavailable.text).not.toContain('synthetic-private-provider-error');
  });

  it('registers, uploads binary and JSON payloads, downloads with safe headers, and populates work item detail', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `att-hp-${suffix}@example.com`, 'Attachment Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `att-hp-${suffix}`, 'Att HP WS');
    const workItemId = await createWorkItem(app, owner.cookie, workspaceId, 'Upload SOC2 docs');

    // 1. Register binary PNG with hostile filename characters to test sanitization
    const pngPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xde, 0xad]);
    const expectedPngSha = createHash('sha256').update(pngPayload).digest('hex');

    const regPngRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'dir/evil"quote\r\n;name.png',
        mimeType: 'image/png',
        byteSize: pngPayload.length,
      });
    expect(regPngRes.status).toBe(201);
    const pngRegistered = createAttachmentSuccessEnvelopeSchema.parse(regPngRes.body).data;
    expect(pngRegistered.uploadUrl).toBe(`/api/storage/stub/${pngRegistered.storageKey}`);
    expect(pngRegistered.attachment.checksumSha256).toBeNull();
    expect(pngRegistered.auditEntry.entityType).toBe('attachment');
    expect(pngRegistered.auditEntry.entityId).toBe(pngRegistered.attachment.id);
    expect(pngRegistered.auditEntry.action).toBe('attachment.created');

    // Download before upload -> 404 RESOURCE_NOT_FOUND
    const preUploadDownload = await request(app)
      .get(
        `/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments/${pngRegistered.attachment.id}/download`,
      )
      .set('Cookie', owner.cookie);
    expect(preUploadDownload.status).toBe(404);
    expect(problemDetailsSchema.parse(preUploadDownload.body).code).toBe('RESOURCE_NOT_FOUND');

    // PUT binary payload
    const putPngRes = await request(app)
      .put(pngRegistered.uploadUrl)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'image/png')
      .send(pngPayload);
    expect(putPngRes.status).toBe(200);
    const putPngData = stubUploadSuccessEnvelopeSchema.parse(putPngRes.body).data;
    expect(putPngData.storageKey).toBe(pngRegistered.storageKey);
    expect(putPngData.byteSize).toBe(pngPayload.length);
    expect(putPngData.checksumSha256).toBe(expectedPngSha);

    // Download PNG and verify exact bytes + security headers
    const downloadPngRes = await request(app)
      .get(
        `/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments/${pngRegistered.attachment.id}/download`,
      )
      .set('Cookie', owner.cookie)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(downloadPngRes.status).toBe(200);
    expect(Buffer.isBuffer(downloadPngRes.body)).toBe(true);
    expect((downloadPngRes.body as Buffer).equals(pngPayload)).toBe(true);
    expect(downloadPngRes.headers['content-type']).toContain('image/png');
    expect(downloadPngRes.headers['x-content-type-options']).toBe('nosniff');
    expect(downloadPngRes.headers['cache-control']).toBe('private, no-store');
    expect(downloadPngRes.headers['content-disposition']).toBe(
      'attachment; filename="evil_quote_name.png"; filename*=UTF-8\'\'evil_quote_name.png',
    );

    // 2. Register & upload application/json payload to prove express.json bypass
    const jsonText = JSON.stringify({ hello: 'orbitdesk', items: [1, 2, 3] });
    const jsonPayload = Buffer.from(jsonText, 'utf8');
    const expectedJsonSha = createHash('sha256').update(jsonPayload).digest('hex');

    const regJsonRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'manifest.json',
        mimeType: 'application/json',
        byteSize: jsonPayload.length,
      });
    expect(regJsonRes.status).toBe(201);
    const jsonRegistered = createAttachmentSuccessEnvelopeSchema.parse(regJsonRes.body).data;

    const putJsonRes = await request(app)
      .put(jsonRegistered.uploadUrl)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send(jsonText);
    expect(putJsonRes.status).toBe(200);
    expect(stubUploadSuccessEnvelopeSchema.parse(putJsonRes.body).data.checksumSha256).toBe(
      expectedJsonSha,
    );

    // 3. Work item detail includes both attachments with populated checksumSha256
    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItemId}`)
      .set('Cookie', owner.cookie);
    expect(detailRes.status).toBe(200);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.attachments).toHaveLength(2);
    expect(detail.attachments[0]?.id).toBe(pngRegistered.attachment.id);
    expect(detail.attachments[0]?.checksumSha256).toBe(expectedPngSha);
    expect(detail.attachments[1]?.id).toBe(jsonRegistered.attachment.id);
    expect(detail.attachments[1]?.checksumSha256).toBe(expectedJsonSha);

    // 4. Re-uploading to an already-uploaded attachment -> 409 CONFLICT
    const overwriteRes = await request(app)
      .put(pngRegistered.uploadUrl)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'image/png')
      .send(pngPayload);
    expect(overwriteRes.status).toBe(409);
    expect(problemDetailsSchema.parse(overwriteRes.body).code).toBe('CONFLICT');
  });

  it('rejects stub uploads whose payload length does not match registered byteSize (422)', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `att-size-${suffix}@example.com`, 'Size Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `att-size-${suffix}`, 'Size WS');
    const workItemId = await createWorkItem(app, owner.cookie, workspaceId, 'Size check item');

    const regRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'exact.txt',
        mimeType: 'text/plain',
        byteSize: 10,
      });
    expect(regRes.status).toBe(201);
    const { uploadUrl } = createAttachmentSuccessEnvelopeSchema.parse(regRes.body).data;

    const mismatchRes = await request(app)
      .put(uploadUrl)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('short', 'utf8'));
    expect(mismatchRes.status).toBe(422);
    expect(problemDetailsSchema.parse(mismatchRes.body).code).toBe('VALIDATION_ERROR');
  });

  it('rejects invalid MIME types, oversized registrations (422), and oversized uploads (413)', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `att-val-${suffix}@example.com`, 'Val Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `att-val-${suffix}`, 'Val WS');
    const workItemId = await createWorkItem(app, owner.cookie, workspaceId, 'Validation checks');

    const overLimitReg = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'too-big.pdf',
        mimeType: 'application/pdf',
        byteSize: MAX_ATTACHMENT_BYTES + 1,
      });
    expect(overLimitReg.status).toBe(422);
    expect(problemDetailsSchema.parse(overLimitReg.body).code).toBe('VALIDATION_ERROR');

    for (const badMime of ['text/html', 'application/x-executable']) {
      const badMimeRes = await request(app)
        .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
        .set('Cookie', owner.cookie)
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          fileName: 'bad.bin',
          mimeType: badMime,
          byteSize: 128,
        });
      expect(badMimeRes.status).toBe(422);
      expect(problemDetailsSchema.parse(badMimeRes.body).code).toBe('VALIDATION_ERROR');
    }

    // Valid registration followed by >10 MB PUT -> 413 PAYLOAD_TOO_LARGE
    const validReg = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/attachments`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'large.txt',
        mimeType: 'text/plain',
        byteSize: MAX_ATTACHMENT_BYTES,
      });
    expect(validReg.status).toBe(201);
    const { uploadUrl } = createAttachmentSuccessEnvelopeSchema.parse(validReg.body).data;

    const oversizedPayload = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x41);
    const putOversized = await request(app)
      .put(uploadUrl)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(oversizedPayload);
    expect(putOversized.status).toBe(413);
    expect(putOversized.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(putOversized.body).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('blocks path-traversal keys (400), unauthenticated/CSRF requests, and unmounted stub driver (404)', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `att-sec-${suffix}@example.com`, 'Sec Owner');

    // Direct adapter traversal unit check
    const adapter = new LocalDiskStorageAdapter(storageDir);
    await expect(adapter.putObject('../escape', Buffer.from('nope'))).rejects.toThrow(
      InvalidStorageKeyError,
    );

    const filesBefore = await readdir(storageDir);

    for (const badPath of [
      '/api/storage/stub/..%2F..%2Fetc%2Fpasswd',
      '/api/storage/stub/..%5C..%5Csecret',
      '/api/storage/stub/a/b',
    ]) {
      const res = await request(app)
        .put(badPath)
        .set('Cookie', owner.cookie)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from('malicious'));
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(problemDetailsSchema.parse(res.body).code).toBe('INVALID_STORAGE_KEY');
    }

    const filesAfter = await readdir(storageDir);
    expect(filesAfter).toEqual(filesBefore);

    // Unauthenticated PUT -> 401 UNAUTHENTICATED
    const unauthRes = await request(app)
      .put('/api/storage/stub/valid_key_123')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('hello'));
    expect(unauthRes.status).toBe(401);
    expect(problemDetailsSchema.parse(unauthRes.body).code).toBe('UNAUTHENTICATED');

    // Missing/bad Origin -> 403 CSRF_ORIGIN_MISMATCH
    const badOriginRes = await request(app)
      .put('/api/storage/stub/valid_key_123')
      .set('Cookie', owner.cookie)
      .set('Origin', 'https://evil.example.com')
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('hello'));
    expect(badOriginRes.status).toBe(403);
    expect(problemDetailsSchema.parse(badOriginRes.body).code).toBe('CSRF_ORIGIN_MISMATCH');

    // When STORAGE_DRIVER=s3 (stub router not mounted) -> 404 RESOURCE_NOT_FOUND
    const s3App = buildTestApp({ storageDriver: 's3' });
    const s3PutRes = await request(s3App)
      .put('/api/storage/stub/valid_key_123')
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('hello'));
    expect(s3PutRes.status).toBe(404);
    expect(problemDetailsSchema.parse(s3PutRes.body).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('enforces strict cross-workspace isolation on stub uploads and attachment downloads', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerUser(app, `att-iso-a-${suffix}@example.com`, 'Iso Owner A');
    const ownerB = await registerUser(app, `att-iso-b-${suffix}@example.com`, 'Iso Owner B');
    const wsA = await createWorkspace(app, ownerA.cookie, `att-iso-a-${suffix}`, 'Iso WS A');
    const wsB = await createWorkspace(app, ownerB.cookie, `att-iso-b-${suffix}`, 'Iso WS B');

    const wiA = await createWorkItem(app, ownerA.cookie, wsA, 'WS A Secret Item');
    const wiB = await createWorkItem(app, ownerB.cookie, wsB, 'WS B Item');

    const payload = Buffer.from('confidential-ws-a-bytes');
    const regRes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items/${wiA}/attachments`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        fileName: 'secret.txt',
        mimeType: 'text/plain',
        byteSize: payload.length,
      });
    expect(regRes.status).toBe(201);
    const registered = createAttachmentSuccessEnvelopeSchema.parse(regRes.body).data;

    // Non-member of Workspace A attempting PUT /api/storage/stub/:storageKey -> 403
    const crossPutRes = await request(app)
      .put(registered.uploadUrl)
      .set('Cookie', ownerB.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(payload);
    expect(crossPutRes.status).toBe(403);
    expect(problemDetailsSchema.parse(crossPutRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Legitimate owner uploads payload
    const okPutRes = await request(app)
      .put(registered.uploadUrl)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'text/plain')
      .send(payload);
    expect(okPutRes.status).toBe(200);

    // Non-member of Workspace A attempting GET /workspaces/wsA/.../download -> 403
    const crossDownloadWsA = await request(app)
      .get(
        `/api/workspaces/${wsA}/work-items/${wiA}/attachments/${registered.attachment.id}/download`,
      )
      .set('Cookie', ownerB.cookie);
    expect(crossDownloadWsA.status).toBe(403);
    expect(problemDetailsSchema.parse(crossDownloadWsA.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Member of Workspace B attempting GET /workspaces/wsB/work-items/wiA/attachments/attA/download -> 404
    const crossDownloadWsBWiA = await request(app)
      .get(
        `/api/workspaces/${wsB}/work-items/${wiA}/attachments/${registered.attachment.id}/download`,
      )
      .set('Cookie', ownerB.cookie);
    expect(crossDownloadWsBWiA.status).toBe(404);
    expect(problemDetailsSchema.parse(crossDownloadWsBWiA.body).code).toBe('RESOURCE_NOT_FOUND');

    // Member of Workspace B attempting GET /workspaces/wsB/work-items/wiB/attachments/attA/download -> 404
    const crossDownloadWsBWiB = await request(app)
      .get(
        `/api/workspaces/${wsB}/work-items/${wiB}/attachments/${registered.attachment.id}/download`,
      )
      .set('Cookie', ownerB.cookie);
    expect(crossDownloadWsBWiB.status).toBe(404);
    expect(problemDetailsSchema.parse(crossDownloadWsBWiB.body).code).toBe('RESOURCE_NOT_FOUND');
  });
});
