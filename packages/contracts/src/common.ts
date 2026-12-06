import { z } from 'zod';

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const WORK_ITEM_KINDS = ['request', 'task'] as const;
export const workItemKindSchema = z.enum(WORK_ITEM_KINDS);
export type WorkItemKind = z.infer<typeof workItemKindSchema>;

export const WORK_ITEM_STATUSES = [
  'open',
  'in_progress',
  'in_review',
  'completed',
  'rejected',
  'cancelled',
] as const;
export const workItemStatusSchema = z.enum(WORK_ITEM_STATUSES);
export type WorkItemStatus = z.infer<typeof workItemStatusSchema>;

export const WORK_ITEM_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const workItemPrioritySchema = z.enum(WORK_ITEM_PRIORITIES);
export type WorkItemPriority = z.infer<typeof workItemPrioritySchema>;

export const APPROVAL_STATUSES = ['pending', 'approved', 'changes_requested', 'rejected'] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_DECISIONS = ['approved', 'changes_requested', 'rejected'] as const;
export const approvalDecisionSchema = z.enum(APPROVAL_DECISIONS);
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;

export const AUDIT_ENTITY_TYPES = [
  'workspace',
  'membership',
  'invitation',
  'work_item',
  'approval',
  'comment',
  'attachment',
] as const;
export const auditEntityTypeSchema = z.enum(AUDIT_ENTITY_TYPES);
export type AuditEntityType = z.infer<typeof auditEntityTypeSchema>;

export const auditEntrySchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  entityType: auditEntityTypeSchema,
  entityId: z.string().uuid(),
  action: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});
export type AuditEntryDto = z.infer<typeof auditEntrySchema>;

export const responseMetaSchema = z.object({
  requestId: z.string().min(1),
});
export type ResponseMeta = z.infer<typeof responseMetaSchema>;

export function apiSuccessEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    meta: responseMetaSchema,
  });
}
export const createResponseEnvelopeSchema = apiSuccessEnvelopeSchema;

export interface ApiSuccessEnvelope<T> {
  data: T;
  meta: ResponseMeta;
}
export type ResponseEnvelope<T> = ApiSuccessEnvelope<T>;

export function createSuccessEnvelope<T>(data: T, requestId: string): ApiSuccessEnvelope<T> {
  return {
    data,
    meta: { requestId },
  };
}
export const createResponseEnvelope = createSuccessEnvelope;

export const PROBLEM_CODES = [
  'VALIDATION_ERROR',
  'INVALID_STATUS_TRANSITION',
  'INVITATION_EMAIL_MISMATCH',
  'INVITATION_EXPIRED',
  'INVITATION_ALREADY_ACCEPTED',
  'UNAUTHENTICATED',
  'SESSION_EXPIRED',
  'INVALID_CREDENTIALS',
  'WORKSPACE_ACCESS_DENIED',
  'INSUFFICIENT_ROLE',
  'SELF_APPROVAL_FORBIDDEN',
  'CSRF_ORIGIN_MISMATCH',
  'RESOURCE_NOT_FOUND',
  'INVITATION_REVOKED',
  'CONFLICT',
  'VERSION_CONFLICT',
  'WORK_ITEM_IN_REVIEW_LOCKED',
  'APPROVAL_ALREADY_DECIDED',
  'LAST_OWNER_PROTECTED',
  'DUPLICATE_WORKSPACE_SLUG',
  'ALREADY_WORKSPACE_MEMBER',
  'RATE_LIMIT_EXCEEDED',
  'INTERNAL_SERVER_ERROR',
  'DEPENDENCY_UNAVAILABLE',
] as const;
export const problemCodeSchema = z.enum(PROBLEM_CODES);
export type ProblemCode = z.infer<typeof problemCodeSchema>;

export const problemFieldErrorSchema = z.object({
  field: z.string().min(1),
  message: z.string().min(1),
});
export type ProblemFieldError = z.infer<typeof problemFieldErrorSchema>;

export const problemDetailsSchema = z.object({
  type: z.string().min(1),
  title: z.string().min(1),
  status: z.number().int().min(400).max(599),
  detail: z.string().min(1),
  code: z.string().min(1),
  requestId: z.string().min(1),
  errors: z.array(problemFieldErrorSchema).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;
