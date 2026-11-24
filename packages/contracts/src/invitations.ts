import { z } from 'zod';
import { authWorkspaceSummarySchema } from './auth.js';
import { apiSuccessEnvelopeSchema, workspaceRoleSchema } from './common.js';

export const createInvitationRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  role: workspaceRoleSchema,
});
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

export const workspaceInvitationParamsSchema = z.object({
  workspaceId: z.string().uuid(),
  invitationId: z.string().uuid(),
});
export type WorkspaceInvitationParams = z.infer<typeof workspaceInvitationParamsSchema>;

export const acceptInvitationParamsSchema = z.object({
  token: z.string().trim().min(16).max(128),
});
export type AcceptInvitationParams = z.infer<typeof acceptInvitationParamsSchema>;

export const invitationStatusSchema = z.enum(['pending', 'accepted', 'revoked', 'expired']);
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

export const workspaceInvitationSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  email: z.string().email(),
  role: workspaceRoleSchema,
  invitedByUserId: z.string().uuid(),
  status: invitationStatusSchema,
  expiresAt: z.string().datetime(),
  acceptedAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type WorkspaceInvitation = z.infer<typeof workspaceInvitationSchema>;

export const createInvitationResponseSchema = z.object({
  invitation: workspaceInvitationSchema,
  token: z.string().min(1).optional(),
  inviteUrl: z.string().min(1).optional(),
});
export type CreateInvitationResponse = z.infer<typeof createInvitationResponseSchema>;
export const createInvitationSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  createInvitationResponseSchema,
);

export const listWorkspaceInvitationsResponseSchema = z.object({
  invitations: z.array(workspaceInvitationSchema),
});
export type ListWorkspaceInvitationsResponse = z.infer<
  typeof listWorkspaceInvitationsResponseSchema
>;
export const listWorkspaceInvitationsSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listWorkspaceInvitationsResponseSchema,
);

export const acceptInvitationResponseSchema = z.object({
  workspace: authWorkspaceSummarySchema,
});
export type AcceptInvitationResponse = z.infer<typeof acceptInvitationResponseSchema>;
export const acceptInvitationSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  acceptInvitationResponseSchema,
);
