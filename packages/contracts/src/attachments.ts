import { z } from 'zod';
import { apiSuccessEnvelopeSchema } from './common.js';
import { auditEntrySchema } from './work-items.js';

export const MAX_ATTACHMENT_BYTES = 10_485_760;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/json',
] as const;

export const attachmentMimeTypeSchema = z.enum(ALLOWED_ATTACHMENT_MIME_TYPES);
export type AttachmentMimeType = z.infer<typeof attachmentMimeTypeSchema>;

export const attachmentMetadataSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  workItemId: z.string().uuid(),
  uploadedByUserId: z.string().uuid(),
  fileName: z.string().min(1),
  mimeType: attachmentMimeTypeSchema,
  byteSize: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
  storageKey: z.string().min(1),
  checksumSha256: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type AttachmentMetadata = z.infer<typeof attachmentMetadataSchema>;

export const createAttachmentBodySchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: attachmentMimeTypeSchema,
  byteSize: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
});
export type CreateAttachmentBody = z.infer<typeof createAttachmentBodySchema>;

export const createAttachmentResponseSchema = z.object({
  attachment: attachmentMetadataSchema,
  uploadUrl: z.string().min(1),
  storageKey: z.string().min(1),
  auditEntry: auditEntrySchema,
});
export type CreateAttachmentResponse = z.infer<typeof createAttachmentResponseSchema>;
export const createAttachmentSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  createAttachmentResponseSchema,
);
