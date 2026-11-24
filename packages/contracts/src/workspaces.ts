import { z } from 'zod';
import { apiSuccessEnvelopeSchema, workspaceRoleSchema } from './common.js';

export const WORKSPACE_SLUG_REGEX = /^[a-z0-9-]{3,40}$/;

export const workspaceSlugSchema = z
  .string()
  .trim()
  .regex(
    WORKSPACE_SLUG_REGEX,
    'Slug must be 3 to 40 characters using lowercase letters, digits, or hyphens.',
  );

export const workspaceIdParamsSchema = z.object({
  workspaceId: z.string().uuid(),
});
export type WorkspaceIdParams = z.infer<typeof workspaceIdParamsSchema>;

export const createWorkspaceRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: workspaceSlugSchema,
});
export type CreateWorkspaceRequest = z.infer<typeof createWorkspaceRequestSchema>;

export const workspaceSchema = z.object({
  id: z.string().uuid(),
  slug: workspaceSlugSchema,
  name: z.string().min(1).max(100),
  createdByUserId: z.string().uuid(),
  role: workspaceRoleSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const createWorkspaceResponseSchema = z.object({
  workspace: workspaceSchema,
});
export type CreateWorkspaceResponse = z.infer<typeof createWorkspaceResponseSchema>;

export const createWorkspaceSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  createWorkspaceResponseSchema,
);

export const workspaceMemberParamsSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
});
export type WorkspaceMemberParams = z.infer<typeof workspaceMemberParamsSchema>;

export const workspaceMemberSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().min(1),
  email: z.string().email(),
  role: workspaceRoleSchema,
  joinedAt: z.string().datetime(),
});
export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;

export const listWorkspaceMembersResponseSchema = z.object({
  members: z.array(workspaceMemberSchema),
});
export type ListWorkspaceMembersResponse = z.infer<typeof listWorkspaceMembersResponseSchema>;
export const listWorkspaceMembersSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listWorkspaceMembersResponseSchema,
);

export const updateMemberRoleRequestSchema = z.object({
  role: workspaceRoleSchema,
});
export type UpdateMemberRoleRequest = z.infer<typeof updateMemberRoleRequestSchema>;

export const updateMemberRoleResponseSchema = z.object({
  member: workspaceMemberSchema,
});
export type UpdateMemberRoleResponse = z.infer<typeof updateMemberRoleResponseSchema>;
export const updateMemberRoleSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  updateMemberRoleResponseSchema,
);
