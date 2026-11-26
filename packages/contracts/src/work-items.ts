import { z } from 'zod';
import {
  apiSuccessEnvelopeSchema,
  auditEntityTypeSchema,
  workItemKindSchema,
  workItemPrioritySchema,
  workItemStatusSchema,
} from './common.js';
import { approvalSchema } from './approvals.js';
import { attachmentMetadataSchema } from './attachments.js';

export const workItemIdParamsSchema = z.object({
  workspaceId: z.string().uuid(),
  workItemId: z.string().uuid(),
});
export type WorkItemIdParams = z.infer<typeof workItemIdParamsSchema>;

export const createWorkItemRequestSchema = z.object({
  kind: workItemKindSchema,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).optional(),
  priority: workItemPrioritySchema.optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
});
export type CreateWorkItemRequest = z.infer<typeof createWorkItemRequestSchema>;

export const listWorkItemsQuerySchema = z.object({
  kind: workItemKindSchema.optional(),
  status: workItemStatusSchema.optional(),
  assigneeId: z.string().uuid().optional(),
  requesterId: z.string().uuid().optional(),
  q: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListWorkItemsQuery = z.infer<typeof listWorkItemsQuerySchema>;

export const workItemSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  kind: workItemKindSchema,
  status: workItemStatusSchema,
  priority: workItemPrioritySchema,
  title: z.string().min(1),
  description: z.string(),
  requesterId: z.string().uuid(),
  assigneeId: z.string().uuid().nullable(),
  dueAt: z.string().datetime().nullable(),
  version: z.number().int().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type WorkItem = z.infer<typeof workItemSchema>;

export const auditEntrySchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  entityType: auditEntityTypeSchema,
  entityId: z.string().uuid(),
  action: z.string().min(1),
  metadata: z.record(z.unknown()),
  createdAt: z.string().datetime(),
});
export type AuditEntryDto = z.infer<typeof auditEntrySchema>;

export const createWorkItemResponseSchema = z.object({
  workItem: workItemSchema,
  auditEntry: auditEntrySchema,
});
export type CreateWorkItemResponse = z.infer<typeof createWorkItemResponseSchema>;
export const createWorkItemSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  createWorkItemResponseSchema,
);

export const listWorkItemsResponseSchema = z.object({
  items: z.array(workItemSchema),
  nextCursor: z.string().nullable(),
});
export type ListWorkItemsResponse = z.infer<typeof listWorkItemsResponseSchema>;
export const listWorkItemsSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listWorkItemsResponseSchema,
);

export const workItemDetailResponseSchema = z.object({
  workItem: workItemSchema,
  approvals: z.array(approvalSchema),
  attachments: z.array(attachmentMetadataSchema),
  auditEntries: z.array(auditEntrySchema),
});
export type WorkItemDetailResponse = z.infer<typeof workItemDetailResponseSchema>;
export const workItemDetailSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  workItemDetailResponseSchema,
);

export const updateWorkItemRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(10000).optional(),
    status: workItemStatusSchema.optional(),
    priority: workItemPrioritySchema.optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    dueAt: z.string().datetime({ offset: true }).nullable().optional(),
    version: z.number().int().min(1),
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.description !== undefined ||
      val.status !== undefined ||
      val.priority !== undefined ||
      val.assigneeId !== undefined ||
      val.dueAt !== undefined,
    { message: 'At least one mutable field must be provided.' },
  );
export type UpdateWorkItemRequest = z.infer<typeof updateWorkItemRequestSchema>;

export const updateWorkItemResponseSchema = z.object({
  workItem: workItemSchema,
  auditEntry: auditEntrySchema,
});
export type UpdateWorkItemResponse = z.infer<typeof updateWorkItemResponseSchema>;
export const updateWorkItemSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  updateWorkItemResponseSchema,
);

// Shared by `submit-approval` and `approval/decide`; both return the same shape.
export const approvalActionResponseSchema = z.object({
  workItem: workItemSchema,
  approval: approvalSchema,
  auditEntry: auditEntrySchema,
});
export type ApprovalActionResponse = z.infer<typeof approvalActionResponseSchema>;
export const approvalActionSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  approvalActionResponseSchema,
);

export const listAuditEntriesQuerySchema = z.object({
  entityType: auditEntityTypeSchema.optional(),
  entityId: z.string().uuid().optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListAuditEntriesQuery = z.infer<typeof listAuditEntriesQuerySchema>;

export const listAuditEntriesResponseSchema = z.object({
  items: z.array(auditEntrySchema),
  nextCursor: z.string().nullable(),
});
export type ListAuditEntriesResponse = z.infer<typeof listAuditEntriesResponseSchema>;
export const listAuditEntriesSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listAuditEntriesResponseSchema,
);
