import { z } from 'zod';
import { approvalDecisionSchema, approvalStatusSchema } from './common.js';

export const approvalSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  workItemId: z.string().uuid(),
  status: approvalStatusSchema,
  requestedByUserId: z.string().uuid(),
  approverId: z.string().uuid().nullable(),
  decidedByUserId: z.string().uuid().nullable(),
  rationale: z.string().nullable(),
  decidedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const submitApprovalBodySchema = z.object({
  approverId: z.string().uuid().nullable().optional(),
  version: z.number().int().min(1),
});
export type SubmitApprovalBody = z.infer<typeof submitApprovalBodySchema>;

export const decideApprovalBodySchema = z
  .object({
    decision: approvalDecisionSchema,
    rationale: z.string().max(2000).optional(),
    version: z.number().int().min(1),
  })
  .superRefine((value, ctx) => {
    const requiresRationale =
      value.decision === 'changes_requested' || value.decision === 'rejected';
    if (
      requiresRationale &&
      (value.rationale === undefined || value.rationale.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rationale'],
        message: 'Rationale is required when requesting changes or rejecting.',
      });
    }
  })
  .transform((value) => {
    const trimmed = value.rationale?.trim();
    return {
      ...value,
      rationale: trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined,
    };
  });
export type DecideApprovalBody = z.infer<typeof decideApprovalBodySchema>;
