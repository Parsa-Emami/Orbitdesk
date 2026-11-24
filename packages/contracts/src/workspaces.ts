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
