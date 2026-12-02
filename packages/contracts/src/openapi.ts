import {
  OpenApiGeneratorV31,
  OpenAPIRegistry,
  extendZodWithOpenApi,
  type ResponseConfig,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { approvalSchema, decideApprovalBodySchema, submitApprovalBodySchema } from './approvals.js';
import {
  attachmentMetadataSchema,
  createAttachmentBodySchema,
  createAttachmentSuccessEnvelopeSchema,
} from './attachments.js';
import {
  authSuccessEnvelopeSchema,
  authUserSchema,
  authWorkspaceSummarySchema,
  loginRequestSchema,
  registerRequestSchema,
  registerSuccessEnvelopeSchema,
} from './auth.js';
import {
  apiSuccessEnvelopeSchema,
  auditEntrySchema,
  problemDetailsSchema,
  responseMetaSchema,
} from './common.js';
import {
  commentSchema,
  createCommentBodySchema,
  createCommentSuccessEnvelopeSchema,
  listCommentsQuerySchema,
  listCommentsSuccessEnvelopeSchema,
} from './comments.js';
import {
  acceptInvitationParamsSchema,
  acceptInvitationSuccessEnvelopeSchema,
  createInvitationRequestSchema,
  createInvitationSuccessEnvelopeSchema,
  listWorkspaceInvitationsSuccessEnvelopeSchema,
  workspaceInvitationParamsSchema,
  workspaceInvitationSchema,
} from './invitations.js';
import {
  listNotificationsQuerySchema,
  listNotificationsSuccessEnvelopeSchema,
  markAllNotificationsReadSuccessEnvelopeSchema,
  markNotificationReadSuccessEnvelopeSchema,
  notificationIdParamsSchema,
  notificationSchema,
} from './notifications.js';
import {
  approvalActionSuccessEnvelopeSchema,
  createWorkItemRequestSchema,
  createWorkItemSuccessEnvelopeSchema,
  listAuditEntriesQuerySchema,
  listAuditEntriesSuccessEnvelopeSchema,
  listWorkItemsQuerySchema,
  listWorkItemsSuccessEnvelopeSchema,
  updateWorkItemRequestSchema,
  updateWorkItemSuccessEnvelopeSchema,
  workItemDetailSuccessEnvelopeSchema,
  workItemIdParamsSchema,
  workItemSchema,
} from './work-items.js';
import {
  createWorkspaceRequestSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkspaceMembersSuccessEnvelopeSchema,
  updateMemberRoleRequestSchema,
  updateMemberRoleSuccessEnvelopeSchema,
  workspaceIdParamsSchema,
  workspaceMemberParamsSchema,
  workspaceMemberSchema,
  workspaceSchema,
} from './workspaces.js';

const JSON_MEDIA_TYPE = 'application/json';
const PROBLEM_MEDIA_TYPE = 'application/problem+json';
const OCTET_STREAM_MEDIA_TYPE = 'application/octet-stream';

const SESSION_SECURITY_SCHEME = 'sessionCookie';
const SESSION_COOKIE_NAME = 'orbitdesk_session';

const attachmentDownloadParamsSchema = workItemIdParamsSchema.extend({
  attachmentId: z.string().uuid(),
});

const stubStorageKeyParamsSchema = z.object({
  storageKey: z.string().min(1),
});

// Documented DTOs that are never referenced directly by a route; registering them
// puts them under `components/schemas` and makes nested occurrences use `$ref`.
const COMPONENT_SCHEMAS: readonly (readonly [string, z.ZodTypeAny])[] = [
  ['ResponseMeta', responseMetaSchema],
  ['AuditEntry', auditEntrySchema],
  ['AuthUser', authUserSchema],
  ['AuthWorkspaceSummary', authWorkspaceSummarySchema],
  ['Workspace', workspaceSchema],
  ['WorkspaceMember', workspaceMemberSchema],
  ['WorkspaceInvitation', workspaceInvitationSchema],
  ['WorkItem', workItemSchema],
  ['Approval', approvalSchema],
  ['Comment', commentSchema],
  ['AttachmentMetadata', attachmentMetadataSchema],
  ['Notification', notificationSchema],
];

function registerSchemas(registry: OpenAPIRegistry) {
  for (const [name, schema] of COMPONENT_SCHEMAS) {
    registry.register(name, schema);
  }

  return {
    problemDetails: registry.register('ProblemDetails', problemDetailsSchema),
    registerRequest: registry.register('RegisterRequest', registerRequestSchema),
    loginRequest: registry.register('LoginRequest', loginRequestSchema),
    createWorkspaceRequest: registry.register(
      'CreateWorkspaceRequest',
      createWorkspaceRequestSchema,
    ),
    updateMemberRoleRequest: registry.register(
      'UpdateMemberRoleRequest',
      updateMemberRoleRequestSchema,
    ),
    createInvitationRequest: registry.register(
      'CreateInvitationRequest',
      createInvitationRequestSchema,
    ),
    createWorkItemRequest: registry.register('CreateWorkItemRequest', createWorkItemRequestSchema),
    updateWorkItemRequest: registry.register('UpdateWorkItemRequest', updateWorkItemRequestSchema),
    submitApprovalRequest: registry.register('SubmitApprovalRequest', submitApprovalBodySchema),
    decideApprovalRequest: registry.register('DecideApprovalRequest', decideApprovalBodySchema),
    createCommentRequest: registry.register('CreateCommentRequest', createCommentBodySchema),
    createAttachmentRequest: registry.register(
      'CreateAttachmentRequest',
      createAttachmentBodySchema,
    ),

    registerEnvelope: registry.register('RegisterResponseEnvelope', registerSuccessEnvelopeSchema),
    authEnvelope: registry.register('AuthResponseEnvelope', authSuccessEnvelopeSchema),
    createWorkspaceEnvelope: registry.register(
      'CreateWorkspaceResponseEnvelope',
      createWorkspaceSuccessEnvelopeSchema,
    ),
    listMembersEnvelope: registry.register(
      'ListWorkspaceMembersResponseEnvelope',
      listWorkspaceMembersSuccessEnvelopeSchema,
    ),
    updateMemberRoleEnvelope: registry.register(
      'UpdateMemberRoleResponseEnvelope',
      updateMemberRoleSuccessEnvelopeSchema,
    ),
    createInvitationEnvelope: registry.register(
      'CreateInvitationResponseEnvelope',
      createInvitationSuccessEnvelopeSchema,
    ),
    listInvitationsEnvelope: registry.register(
      'ListWorkspaceInvitationsResponseEnvelope',
      listWorkspaceInvitationsSuccessEnvelopeSchema,
    ),
    acceptInvitationEnvelope: registry.register(
      'AcceptInvitationResponseEnvelope',
      acceptInvitationSuccessEnvelopeSchema,
    ),
    createWorkItemEnvelope: registry.register(
      'CreateWorkItemResponseEnvelope',
      createWorkItemSuccessEnvelopeSchema,
    ),
    listWorkItemsEnvelope: registry.register(
      'ListWorkItemsResponseEnvelope',
      listWorkItemsSuccessEnvelopeSchema,
    ),
    workItemDetailEnvelope: registry.register(
      'WorkItemDetailResponseEnvelope',
      workItemDetailSuccessEnvelopeSchema,
    ),
    updateWorkItemEnvelope: registry.register(
      'UpdateWorkItemResponseEnvelope',
      updateWorkItemSuccessEnvelopeSchema,
    ),
    approvalActionEnvelope: registry.register(
      'ApprovalActionResponseEnvelope',
      approvalActionSuccessEnvelopeSchema,
    ),
    listAuditEntriesEnvelope: registry.register(
      'ListAuditEntriesResponseEnvelope',
      listAuditEntriesSuccessEnvelopeSchema,
    ),
    createCommentEnvelope: registry.register(
      'CreateCommentResponseEnvelope',
      createCommentSuccessEnvelopeSchema,
    ),
    listCommentsEnvelope: registry.register(
      'ListCommentsResponseEnvelope',
      listCommentsSuccessEnvelopeSchema,
    ),
    createAttachmentEnvelope: registry.register(
      'CreateAttachmentResponseEnvelope',
      createAttachmentSuccessEnvelopeSchema,
    ),
    listNotificationsEnvelope: registry.register(
      'ListNotificationsResponseEnvelope',
      listNotificationsSuccessEnvelopeSchema,
    ),
    markNotificationReadEnvelope: registry.register(
      'MarkNotificationReadResponseEnvelope',
      markNotificationReadSuccessEnvelopeSchema,
    ),
    markAllNotificationsReadEnvelope: registry.register(
      'MarkAllNotificationsReadResponseEnvelope',
      markAllNotificationsReadSuccessEnvelopeSchema,
    ),
  };
}

function createResponders(problemDetails: z.ZodTypeAny) {
  const binaryContentSchema = z.string().openapi({
    format: 'binary',
    description: 'Raw bytes.',
  });

  const jsonResponse = (description: string, schema: z.ZodTypeAny): ResponseConfig => ({
    description,
    content: { [JSON_MEDIA_TYPE]: { schema } },
  });

  const problem = (description: string): ResponseConfig => ({
    description,
    content: { [PROBLEM_MEDIA_TYPE]: { schema: problemDetails } },
  });

  const binaryResponse = (description: string): ResponseConfig => ({
    description,
    content: { [OCTET_STREAM_MEDIA_TYPE]: { schema: binaryContentSchema } },
  });

  return { jsonResponse, problem, binaryResponse, binaryContentSchema };
}

interface OpenApiContext {
  registry: OpenAPIRegistry;
  schemas: ReturnType<typeof registerSchemas>;
  responders: ReturnType<typeof createResponders>;
  sessionSecurity: { sessionCookie: string[] }[];
}

function registerHealthRoutes(ctx: OpenApiContext): void {
  const { registry, responders } = ctx;
  const { jsonResponse, problem } = responders;

  registry.registerPath({
    method: 'get',
    path: '/api/health/live',
    tags: ['Health'],
    summary: 'Liveness probe',
    description: 'Reports that the API process is running. Public.',
    responses: {
      200: jsonResponse(
        'Service is alive.',
        apiSuccessEnvelopeSchema(z.object({ status: z.literal('ok') })),
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/health/ready',
    tags: ['Health'],
    summary: 'Readiness probe',
    description:
      'Reports PostgreSQL and Redis availability. Public. Returns 503 when a required dependency is down.',
    responses: {
      200: jsonResponse(
        'All required dependencies are available.',
        apiSuccessEnvelopeSchema(
          z.object({
            status: z.literal('ok'),
            postgres: z.literal('up'),
            redis: z.literal('up'),
          }),
        ),
      ),
      503: problem('A required dependency (PostgreSQL or Redis) is unavailable.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/openapi.json',
    tags: ['Health'],
    summary: 'OpenAPI 3.1 document',
    description:
      'OpenAPI 3.1 document generated from the `packages/contracts` Zod schemas. Public.',
    responses: {
      200: jsonResponse(
        'OpenAPI 3.1 JSON document.',
        z.object({ openapi: z.string() }).catchall(z.unknown()),
      ),
    },
  });
}

function registerIdentityRoutes(ctx: OpenApiContext): void {
  const { registry, schemas, responders, sessionSecurity } = ctx;
  const { jsonResponse, problem } = responders;

  registry.registerPath({
    method: 'post',
    path: '/api/auth/register',
    tags: ['Auth'],
    summary: 'Register a user',
    description:
      'Creates a user, establishes a server-side session, and sets the HttpOnly session cookie. Rate limited via Redis.',
    request: {
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.registerRequest } },
      },
    },
    responses: {
      201: jsonResponse('User registered and session cookie set.', schemas.registerEnvelope),
      422: problem('Request body failed validation.'),
      429: problem('Too many registration attempts.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/login',
    tags: ['Auth'],
    summary: 'Log in',
    description:
      'Authenticates credentials, establishes a server-side session, sets the HttpOnly session cookie, and returns the caller with their workspace memberships. Rate limited via Redis.',
    request: {
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.loginRequest } },
      },
    },
    responses: {
      200: jsonResponse('Authenticated user with workspace memberships.', schemas.authEnvelope),
      401: problem('Invalid credentials.'),
      422: problem('Request body failed validation.'),
      429: problem('Too many login attempts.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/logout',
    tags: ['Auth'],
    summary: 'Log out',
    description:
      'Marks the session revoked in PostgreSQL, clears the Redis session cache, and clears the session cookie.',
    security: sessionSecurity,
    responses: {
      204: { description: 'Session revoked and cookie cleared.' },
      401: problem('Authentication is required.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/auth/me',
    tags: ['Auth'],
    summary: 'Current user',
    description: 'Returns the authenticated user and their workspace memberships.',
    security: sessionSecurity,
    responses: {
      200: jsonResponse('Authenticated user with workspace memberships.', schemas.authEnvelope),
      401: problem('Authentication is required or the session is no longer valid.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces',
    tags: ['Workspaces'],
    summary: 'Create a workspace',
    description:
      'Creates a workspace, an initial Owner membership for the caller, and an immutable audit entry.',
    security: sessionSecurity,
    request: {
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.createWorkspaceRequest } },
      },
    },
    responses: {
      201: jsonResponse('Workspace created.', schemas.createWorkspaceEnvelope),
      401: problem('Authentication is required.'),
      409: problem('A workspace with this slug already exists.'),
      422: problem('Request body failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/members',
    tags: ['Workspaces'],
    summary: 'List workspace members',
    description: 'Lists memberships of the workspace with roles and join timestamps.',
    security: sessionSecurity,
    request: { params: workspaceIdParamsSchema },
    responses: {
      200: jsonResponse('Workspace members.', schemas.listMembersEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      422: problem('Path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/workspaces/{workspaceId}/members/{userId}',
    tags: ['Workspaces'],
    summary: 'Update a member role',
    description:
      'Owner or Admin only (only an Owner can grant or revoke the `owner` role). Rejects when the target is the last Owner. Downgrading an Owner/Admin to Member unassigns them from pending approvals in the same transaction.',
    security: sessionSecurity,
    request: {
      params: workspaceMemberParamsSchema,
      body: {
        required: true,
        content: {
          [JSON_MEDIA_TYPE]: { schema: schemas.updateMemberRoleRequest },
        },
      },
    },
    responses: {
      200: jsonResponse('Membership updated.', schemas.updateMemberRoleEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller lacks the required workspace role.'),
      404: problem('Membership not found.'),
      409: problem('The target is the last workspace Owner.'),
      422: problem('Request body or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/members/{userId}',
    tags: ['Workspaces'],
    summary: 'Remove a workspace member',
    description:
      'Owner or Admin only, or self-leave when not the sole Owner. Rejects when the target is the sole Owner. Unassigns the removed user from pending approvals and active work items in the same transaction.',
    security: sessionSecurity,
    request: { params: workspaceMemberParamsSchema },
    responses: {
      204: { description: 'Membership removed and audit entry recorded.' },
      401: problem('Authentication is required.'),
      403: problem('The caller lacks the required workspace role.'),
      404: problem('Membership not found.'),
      409: problem('The target is the sole workspace Owner.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/invitations',
    tags: ['Workspaces'],
    summary: 'List workspace invitations',
    description: 'Owner or Admin only. Returns invitations with their current status.',
    security: sessionSecurity,
    request: { params: workspaceIdParamsSchema },
    responses: {
      200: jsonResponse('Workspace invitations.', schemas.listInvitationsEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller lacks the required workspace role.'),
      422: problem('Path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/invitations',
    tags: ['Workspaces'],
    summary: 'Invite a user',
    description:
      'Owner or Admin only. Creates a 7-day invitation storing only the token hash, writes an audit entry, and enqueues an email-only outbox event in the same transaction. Raw token and invite URL are returned outside production.',
    security: sessionSecurity,
    request: {
      params: workspaceIdParamsSchema,
      body: {
        required: true,
        content: {
          [JSON_MEDIA_TYPE]: { schema: schemas.createInvitationRequest },
        },
      },
    },
    responses: {
      201: jsonResponse('Invitation created.', schemas.createInvitationEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller lacks the required workspace role.'),
      409: problem('The invited user is already a workspace member.'),
      422: problem('Request body or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/workspaces/{workspaceId}/invitations/{invitationId}',
    tags: ['Workspaces'],
    summary: 'Revoke an invitation',
    description: 'Owner or Admin only. Marks a pending invitation as revoked.',
    security: sessionSecurity,
    request: { params: workspaceInvitationParamsSchema },
    responses: {
      204: { description: 'Invitation revoked.' },
      401: problem('Authentication is required.'),
      403: problem('The caller lacks the required workspace role.'),
      404: problem('Invitation not found.'),
      410: problem('Invitation was already revoked.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/invitations/{token}/accept',
    tags: ['Workspaces'],
    summary: 'Accept an invitation',
    description:
      'Accepts an unexpired invitation whose email matches the authenticated user, inserts the membership, and records an audit entry. Rate limited via Redis.',
    security: sessionSecurity,
    request: { params: acceptInvitationParamsSchema },
    responses: {
      200: jsonResponse(
        'Invitation accepted and membership created.',
        schemas.acceptInvitationEnvelope,
      ),
      401: problem('Authentication is required.'),
      409: problem('Invitation was already accepted.'),
      410: problem('Invitation was revoked.'),
      422: problem('Invitation expired, email mismatch, or invalid parameters.'),
      429: problem('Too many invitation accept attempts.'),
      500: problem('Unexpected server error.'),
    },
  });
}

function registerWorkItemRoutes(ctx: OpenApiContext): void {
  const { registry, schemas, responders, sessionSecurity } = ctx;
  const { jsonResponse, problem } = responders;

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/work-items',
    tags: ['Work Items'],
    summary: 'List work items',
    description:
      'Lists workspace-scoped work items with optional filters. `q` uses PostgreSQL full-text search (`websearch_to_tsquery`) ordered by `ts_rank` then `updated_at`. Results are strictly scoped by `workspaceId`.',
    security: sessionSecurity,
    request: {
      params: workspaceIdParamsSchema,
      query: listWorkItemsQuerySchema,
    },
    responses: {
      200: jsonResponse('Paginated work items.', schemas.listWorkItemsEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      422: problem('Query or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/work-items',
    tags: ['Work Items'],
    summary: 'Create a work item',
    description:
      'Creates a Request or Task in `open` status with `version: 1` and writes the initial audit entry.',
    security: sessionSecurity,
    request: {
      params: workspaceIdParamsSchema,
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.createWorkItemRequest } },
      },
    },
    responses: {
      201: jsonResponse('Work item created.', schemas.createWorkItemEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      422: problem('Request body or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}',
    tags: ['Work Items'],
    summary: 'Get a work item',
    description:
      'Returns the work item with its approvals, attachment metadata, and recent audit entries. Comments are served by the dedicated comments endpoint.',
    security: sessionSecurity,
    request: { params: workItemIdParamsSchema },
    responses: {
      200: jsonResponse('Work item detail.', schemas.workItemDetailEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Work item not found in this workspace.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}',
    tags: ['Work Items'],
    summary: 'Update a work item',
    description:
      'Optimistic concurrency via `version`. Returns 409 `VERSION_CONFLICT` on stale versions and 409 `WORK_ITEM_IN_REVIEW_LOCKED` while the item is in `in_review`.',
    security: sessionSecurity,
    request: {
      params: workItemIdParamsSchema,
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.updateWorkItemRequest } },
      },
    },
    responses: {
      200: jsonResponse('Work item updated.', schemas.updateWorkItemEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Work item not found in this workspace.'),
      409: problem('Stale version or the work item is locked in review.'),
      422: problem('Request body, transition, or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/submit-approval',
    tags: ['Approvals'],
    summary: 'Submit a work item for approval',
    description:
      'Atomically transitions an `open`/`in_progress` work item to `in_review` (`version + 1`), creates one `pending` approval, writes an audit entry, and enqueues outbox events for the designated approver or all workspace Owners/Admins (requester excluded). Self-approval is rejected with 403 `SELF_APPROVAL_FORBIDDEN`.',
    security: sessionSecurity,
    request: {
      params: workItemIdParamsSchema,
      body: {
        required: true,
        content: {
          [JSON_MEDIA_TYPE]: { schema: schemas.submitApprovalRequest },
        },
      },
    },
    responses: {
      200: jsonResponse(
        'Approval requested and work item moved to `in_review`.',
        schemas.approvalActionEnvelope,
      ),
      401: problem('Authentication is required.'),
      403: problem('Self-approval is forbidden or the caller is not a member.'),
      404: problem('Work item not found in this workspace.'),
      409: problem('Stale version, pending approval conflict, or locked item.'),
      422: problem('Invalid status transition, approver, or parameters.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/approval/decide',
    tags: ['Approvals'],
    summary: 'Decide a pending approval',
    description:
      'Authorized Approver only (Owner, Admin, or the designated `approver_id`; never the requester). `approved` → `completed`, `changes_requested` → `open`, `rejected` → `rejected`, each incrementing `version` and writing an audit entry plus an outbox notification to the requester. Rationale is required for `changes_requested` and `rejected`.',
    security: sessionSecurity,
    request: {
      params: workItemIdParamsSchema,
      body: {
        required: true,
        content: {
          [JSON_MEDIA_TYPE]: { schema: schemas.decideApprovalRequest },
        },
      },
    },
    responses: {
      200: jsonResponse('Approval decided.', schemas.approvalActionEnvelope),
      401: problem('Authentication is required.'),
      403: problem('Self-approval is forbidden or the caller is not an authorized approver.'),
      404: problem('Work item or pending approval not found.'),
      409: problem('Stale version or the approval was already decided.'),
      422: problem('Invalid decision, missing rationale, or parameters.'),
      500: problem('Unexpected server error.'),
    },
  });
}

function registerCollaborationRoutes(ctx: OpenApiContext): void {
  const { registry, schemas, responders, sessionSecurity } = ctx;
  const { jsonResponse, problem, binaryResponse, binaryContentSchema } = responders;

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/comments',
    tags: ['Comments & Attachments'],
    summary: 'List work item comments',
    description:
      'Cursor-paginated comments ordered oldest-first (discussion thread order), default limit 50.',
    security: sessionSecurity,
    request: { params: workItemIdParamsSchema, query: listCommentsQuerySchema },
    responses: {
      200: jsonResponse('Paginated comments.', schemas.listCommentsEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Work item not found in this workspace.'),
      422: problem('Query or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/comments',
    tags: ['Comments & Attachments'],
    summary: 'Post a comment',
    description:
      'Comments are append-only. Writes the comment, an audit entry, and `comment.created` outbox events for the requester and assignee (deduplicated, author excluded) in one transaction.',
    security: sessionSecurity,
    request: {
      params: workItemIdParamsSchema,
      body: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: schemas.createCommentRequest } },
      },
    },
    responses: {
      201: jsonResponse('Comment created.', schemas.createCommentEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Work item not found in this workspace.'),
      422: problem('Request body or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/attachments',
    tags: ['Comments & Attachments'],
    summary: 'Register attachment metadata',
    description:
      'Enforces the 10 MB maximum and the allowed MIME type list before issuing an upload contract. Persists attachment metadata and an audit entry, returning the upload URL and storage key.',
    security: sessionSecurity,
    request: {
      params: workItemIdParamsSchema,
      body: {
        required: true,
        content: {
          [JSON_MEDIA_TYPE]: { schema: schemas.createAttachmentRequest },
        },
      },
    },
    responses: {
      201: jsonResponse(
        'Attachment metadata registered with upload contract.',
        schemas.createAttachmentEnvelope,
      ),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Work item not found in this workspace.'),
      422: problem('Disallowed MIME type, oversized file, or invalid parameters.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/storage/stub/{storageKey}',
    tags: ['Comments & Attachments'],
    summary: 'Upload bytes to the local storage stub',
    description:
      'Development and test only; mounted only when `STORAGE_DRIVER=stub`. Stores raw bytes in `LOCAL_STORAGE_DIR` with a 10 MB cap and rejects path traversal in `storageKey`.',
    security: sessionSecurity,
    request: {
      params: stubStorageKeyParamsSchema,
      body: {
        required: true,
        content: { [OCTET_STREAM_MEDIA_TYPE]: { schema: binaryContentSchema } },
      },
    },
    responses: {
      200: jsonResponse(
        'Bytes stored.',
        apiSuccessEnvelopeSchema(
          z.object({
            storageKey: z.string().min(1),
            byteSize: z.number().int().min(0),
          }),
        ),
      ),
      401: problem('Authentication is required.'),
      400: problem('Invalid storage key.'),
      413: problem('Attachment payload exceeds 10 MB.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/work-items/{workItemId}/attachments/{attachmentId}/download',
    tags: ['Comments & Attachments'],
    summary: 'Download an attachment',
    description:
      'Streams attachment bytes with the stored `Content-Type`, `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff`. Strictly scoped to the workspace.',
    security: sessionSecurity,
    request: { params: attachmentDownloadParamsSchema },
    responses: {
      200: binaryResponse('Attachment bytes.'),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Attachment not found in this workspace.'),
      500: problem('Unexpected server error.'),
    },
  });
}

function registerAuditAndNotificationRoutes(ctx: OpenApiContext): void {
  const { registry, schemas, responders, sessionSecurity } = ctx;
  const { jsonResponse, problem } = responders;

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/audit-entries',
    tags: ['Audit'],
    summary: 'List audit entries',
    description:
      'Cursor-paginated immutable audit entries for the workspace, optionally filtered by entity type and id.',
    security: sessionSecurity,
    request: {
      params: workspaceIdParamsSchema,
      query: listAuditEntriesQuerySchema,
    },
    responses: {
      200: jsonResponse('Paginated audit entries.', schemas.listAuditEntriesEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      422: problem('Query or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/workspaces/{workspaceId}/notifications',
    tags: ['Notifications'],
    summary: 'List notifications',
    description:
      'Lists the caller`s in-app notifications in the workspace, newest first, with an `unreadCount` covering all unread notifications (not only the current page).',
    security: sessionSecurity,
    request: {
      params: workspaceIdParamsSchema,
      query: listNotificationsQuerySchema,
    },
    responses: {
      200: jsonResponse(
        'Paginated notifications with unread count.',
        schemas.listNotificationsEnvelope,
      ),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      422: problem('Query or path parameters failed validation.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/notifications/{notificationId}/read',
    tags: ['Notifications'],
    summary: 'Mark a notification as read',
    description:
      'Idempotent and preserves the original `read_at`. Reading another recipient`s notification returns 404.',
    security: sessionSecurity,
    request: { params: notificationIdParamsSchema },
    responses: {
      200: jsonResponse(
        'Notification marked read with the updated unread count.',
        schemas.markNotificationReadEnvelope,
      ),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      404: problem('Notification not found for this recipient.'),
      500: problem('Unexpected server error.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/workspaces/{workspaceId}/notifications/read-all',
    tags: ['Notifications'],
    summary: 'Mark all notifications as read',
    description:
      'Atomically marks every unread notification of the caller in the workspace as read and returns the marked and unread counts.',
    security: sessionSecurity,
    request: { params: workspaceIdParamsSchema },
    responses: {
      200: jsonResponse('Notifications marked read.', schemas.markAllNotificationsReadEnvelope),
      401: problem('Authentication is required.'),
      403: problem('The caller is not a member of this workspace.'),
      500: problem('Unexpected server error.'),
    },
  });
}

function buildDocument() {
  const registry = new OpenAPIRegistry();
  const schemas = registerSchemas(registry);

  registry.registerComponent('securitySchemes', SESSION_SECURITY_SCHEME, {
    type: 'apiKey',
    in: 'cookie',
    name: SESSION_COOKIE_NAME,
    description:
      'Opaque server-side session delivered as an HttpOnly, SameSite=Lax cookie by same-origin `/api/*` routing.',
  });

  const ctx: OpenApiContext = {
    registry,
    schemas,
    responders: createResponders(schemas.problemDetails),
    sessionSecurity: [{ [SESSION_SECURITY_SCHEME]: [] }],
  };

  registerHealthRoutes(ctx);
  registerIdentityRoutes(ctx);
  registerWorkItemRoutes(ctx);
  registerCollaborationRoutes(ctx);
  registerAuditAndNotificationRoutes(ctx);

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Orbitdesk API',
      version: '1.0.0',
      description:
        'Workspace-scoped API for requests, tasks, atomic approvals, comments, attachments, notifications, and immutable audit history. Workspace-scoped endpoints are addressed under /api/workspaces/{workspaceId} and require the session cookie. Errors use RFC 9457 application/problem+json.',
    },
    servers: [
      {
        url: '/',
        description: 'Same-origin `/api/*` proxy used by apps/web.',
      },
    ],
    tags: [
      { name: 'Health', description: 'Liveness, readiness, and the OpenAPI document.' },
      { name: 'Auth', description: 'Registration, sessions, and the current user.' },
      {
        name: 'Workspaces',
        description: 'Workspaces, memberships, roles, and invitations.',
      },
      { name: 'Work Items', description: 'Requests, tasks, search, and lifecycle.' },
      { name: 'Approvals', description: 'Atomic single-stage approval lifecycle.' },
      {
        name: 'Comments & Attachments',
        description: 'Append-only comments and attachment metadata with a storage stub.',
      },
      { name: 'Audit', description: 'Immutable workspace audit history.' },
      { name: 'Notifications', description: 'In-app notifications and read state.' },
    ],
  });
}

let cachedDocument: ReturnType<typeof buildDocument> | undefined;

/**
 * Builds (once) and returns the OpenAPI 3.1 document generated from the
 * `packages/contracts` Zod schemas served at `GET /api/openapi.json`.
 */
export function createOpenApiDocument(): ReturnType<typeof buildDocument> {
  if (cachedDocument === undefined) {
    extendZodWithOpenApi(z);
    cachedDocument = buildDocument();
  }
  return cachedDocument;
}
