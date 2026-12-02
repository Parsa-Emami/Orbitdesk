import { createHash, randomUUID } from 'node:crypto';
import {
  attachmentMimeTypeSchema,
  type AttachmentMetadata,
  type CreateAttachmentBody,
  type CreateAttachmentResponse,
} from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { AttachmentMetadataRow, Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry, serializeAuditEntryDto } from '../identity/audit.repo.js';
import { assertValidStorageKey, type ObjectStorageAdapter } from './storage-adapter.js';
import { createWorkItemsRepo, type WorkItemsRepo } from './work-items.repo.js';

export interface AttachmentsServiceDependencies {
  db: Kysely<Database>;
  storageAdapter: ObjectStorageAdapter;
  workItemsRepo?: WorkItemsRepo;
}

export interface StubUploadResult {
  storageKey: string;
  byteSize: number;
  checksumSha256: string;
}

export interface DownloadAttachmentResult {
  attachment: AttachmentMetadata;
  data: Buffer;
}

export interface AttachmentsService {
  registerAttachment(
    workspaceId: string,
    actorUserId: string,
    workItemId: string,
    input: CreateAttachmentBody,
  ): Promise<CreateAttachmentResponse>;
  uploadStubObject(
    actorUserId: string,
    storageKey: string,
    data: Buffer,
  ): Promise<StubUploadResult>;
  downloadAttachment(
    workspaceId: string,
    workItemId: string,
    attachmentId: string,
  ): Promise<DownloadAttachmentResult>;
}

export function mapAttachmentMetadataRow(row: AttachmentMetadataRow): AttachmentMetadata {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workItemId: row.work_item_id,
    uploadedByUserId: row.uploaded_by_user_id,
    fileName: row.file_name,
    mimeType: attachmentMimeTypeSchema.parse(row.mime_type),
    byteSize: Number(row.byte_size),
    storageKey: row.storage_key,
    checksumSha256: row.checksum_sha256,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listWorkItemAttachments(
  executor: Kysely<Database>,
  workspaceId: string,
  workItemId: string,
): Promise<AttachmentMetadata[]> {
  const rows = await executor
    .selectFrom('attachment_metadata')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('work_item_id', '=', workItemId)
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')
    .execute();

  return rows.map(mapAttachmentMetadataRow);
}

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

function toAsciiFallback(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    out += code >= 0x20 && code <= 0x7e ? input[i] : '_';
  }
  return out;
}

export function buildContentDisposition(fileName: string): string {
  const baseName = fileName.replace(/^.*[/\\]/, '');
  const sanitized =
    stripControlChars(baseName)
      .replace(/["\\;]/g, '_')
      .trim() || 'attachment';
  const asciiFallback = toAsciiFallback(sanitized);
  const rfc5987 = encodeURIComponent(sanitized);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`;
}

export function createAttachmentsService(deps: AttachmentsServiceDependencies): AttachmentsService {
  const workItemsRepo = deps.workItemsRepo ?? createWorkItemsRepo(deps.db);

  return {
    async registerAttachment(
      workspaceId: string,
      actorUserId: string,
      workItemId: string,
      input: CreateAttachmentBody,
    ): Promise<CreateAttachmentResponse> {
      return deps.db.transaction().execute(async (trx) => {
        const workItem = await workItemsRepo.findById(workspaceId, workItemId, trx);
        if (workItem === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Work item not found.',
          });
        }

        const attachmentId = randomUUID();
        const storageKey = `${workspaceId}_${workItemId}_${attachmentId}`;
        const target = await deps.storageAdapter.createUploadTarget(storageKey, {
          mimeType: input.mimeType,
          byteSize: input.byteSize,
        });

        const row = await trx
          .insertInto('attachment_metadata')
          .values({
            id: attachmentId,
            workspace_id: workspaceId,
            work_item_id: workItemId,
            uploaded_by_user_id: actorUserId,
            file_name: input.fileName,
            mime_type: input.mimeType,
            byte_size: input.byteSize,
            storage_key: target.storageKey,
            checksum_sha256: null,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        const attachment = mapAttachmentMetadataRow(row);

        const auditEntry = await appendAuditEntry(trx, {
          workspaceId,
          actorUserId,
          entityType: 'attachment',
          entityId: attachment.id,
          action: 'attachment.created',
          metadata: {
            workItemId,
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            byteSize: attachment.byteSize,
            storageKey: attachment.storageKey,
          },
        });

        return {
          attachment,
          uploadUrl: target.uploadUrl,
          storageKey: target.storageKey,
          auditEntry: serializeAuditEntryDto(auditEntry),
        };
      });
    },

    async uploadStubObject(
      actorUserId: string,
      storageKey: string,
      data: Buffer,
    ): Promise<StubUploadResult> {
      assertValidStorageKey(storageKey);

      if (data.length === 0) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          detail: 'Attachment payload cannot be empty.',
        });
      }

      const row = await deps.db
        .selectFrom('attachment_metadata')
        .selectAll()
        .where('storage_key', '=', storageKey)
        .executeTakeFirst();

      if (row === undefined) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Attachment upload target not found.',
        });
      }

      const isMember = await workItemsRepo.isWorkspaceMember(row.workspace_id, actorUserId);
      if (!isMember) {
        throw new AppError({
          code: 'WORKSPACE_ACCESS_DENIED',
          detail: 'You do not have access to this workspace.',
        });
      }

      if (row.checksum_sha256 !== null) {
        throw new AppError({
          code: 'CONFLICT',
          detail: 'Attachment payload has already been uploaded.',
        });
      }

      if (data.length !== Number(row.byte_size)) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          detail: 'Uploaded payload size does not match registered byteSize.',
        });
      }

      const checksumSha256 = createHash('sha256').update(data).digest('hex');
      await deps.storageAdapter.putObject(storageKey, data);

      await deps.db
        .updateTable('attachment_metadata')
        .set({ checksum_sha256: checksumSha256 })
        .where('workspace_id', '=', row.workspace_id)
        .where('id', '=', row.id)
        .execute();

      return {
        storageKey,
        byteSize: data.length,
        checksumSha256,
      };
    },

    async downloadAttachment(
      workspaceId: string,
      workItemId: string,
      attachmentId: string,
    ): Promise<DownloadAttachmentResult> {
      const row = await deps.db
        .selectFrom('attachment_metadata')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('work_item_id', '=', workItemId)
        .where('id', '=', attachmentId)
        .executeTakeFirst();

      if (row === undefined) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Attachment not found.',
        });
      }

      const attachment = mapAttachmentMetadataRow(row);
      const data = await deps.storageAdapter.getObject(attachment.storageKey);
      if (data === null) {
        throw new AppError({
          code: 'RESOURCE_NOT_FOUND',
          detail: 'Attachment file has not been uploaded yet.',
        });
      }

      return { attachment, data };
    },
  };
}
