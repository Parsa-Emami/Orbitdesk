import { z } from 'zod';
import { apiSuccessEnvelopeSchema } from './common.js';
import { auditEntrySchema } from './work-items.js';

export const commentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  workItemId: z.string().uuid(),
  authorId: z.string().uuid(),
  body: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Comment = z.infer<typeof commentSchema>;

export const createCommentBodySchema = z.object({
  body: z.string().trim().min(1).max(10000),
});
export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;

export const listCommentsQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;

export const createCommentResponseSchema = z.object({
  comment: commentSchema,
  auditEntry: auditEntrySchema,
});
export type CreateCommentResponse = z.infer<typeof createCommentResponseSchema>;
export const createCommentSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  createCommentResponseSchema,
);

export const listCommentsResponseSchema = z.object({
  items: z.array(commentSchema),
  nextCursor: z.string().nullable(),
});
export type ListCommentsResponse = z.infer<typeof listCommentsResponseSchema>;
export const listCommentsSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listCommentsResponseSchema,
);
