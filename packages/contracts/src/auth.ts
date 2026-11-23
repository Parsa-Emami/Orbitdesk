import { z } from 'zod';
import { apiSuccessEnvelopeSchema, workspaceRoleSchema } from './common.js';

export const normalizedEmailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((email) => email.toLowerCase());

export const registerRequestSchema = z.object({
  email: normalizedEmailSchema,
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(1).max(100),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: normalizedEmailSchema,
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authWorkspaceSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  role: workspaceRoleSchema,
});
export type AuthWorkspaceSummary = z.infer<typeof authWorkspaceSummarySchema>;

export const registerResponseSchema = z.object({
  user: authUserSchema,
});
export type RegisterResponse = z.infer<typeof registerResponseSchema>;

export const authResponseSchema = z.object({
  user: authUserSchema,
  workspaces: z.array(authWorkspaceSummarySchema),
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const loginResponseSchema = authResponseSchema;
export type LoginResponse = AuthResponse;

export const registerSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(registerResponseSchema);
export const authSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(authResponseSchema);
