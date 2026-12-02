import {
  acceptInvitationSuccessEnvelopeSchema,
  apiSuccessEnvelopeSchema,
  approvalActionSuccessEnvelopeSchema,
  authResponseSchema,
  createAttachmentSuccessEnvelopeSchema,
  createCommentSuccessEnvelopeSchema,
  createInvitationSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listAuditEntriesSuccessEnvelopeSchema,
  listCommentsSuccessEnvelopeSchema,
  listNotificationsSuccessEnvelopeSchema,
  listWorkItemsSuccessEnvelopeSchema,
  listWorkspaceInvitationsSuccessEnvelopeSchema,
  listWorkspaceMembersSuccessEnvelopeSchema,
  markAllNotificationsReadSuccessEnvelopeSchema,
  markNotificationReadSuccessEnvelopeSchema,
  problemDetailsSchema,
  registerResponseSchema,
  updateMemberRoleSuccessEnvelopeSchema,
  updateWorkItemSuccessEnvelopeSchema,
  workItemDetailSuccessEnvelopeSchema,
  type AcceptInvitationResponse,
  type ApiSuccessEnvelope,
  type ApprovalActionResponse,
  type AuthResponse,
  type AuthWorkspaceSummary,
  type CreateAttachmentBody,
  type CreateAttachmentResponse,
  type CreateCommentBody,
  type CreateCommentResponse,
  type CreateInvitationRequest,
  type CreateInvitationResponse,
  type CreateWorkItemRequest,
  type CreateWorkItemResponse,
  type CreateWorkspaceRequest,
  type CreateWorkspaceResponse,
  type DecideApprovalBody,
  type ListAuditEntriesQuery,
  type ListAuditEntriesResponse,
  type ListCommentsQuery,
  type ListCommentsResponse,
  type ListNotificationsQuery,
  type ListNotificationsResponse,
  type ListWorkItemsQuery,
  type ListWorkItemsResponse,
  type ListWorkspaceInvitationsResponse,
  type ListWorkspaceMembersResponse,
  type LoginRequest,
  type MarkAllNotificationsReadResponse,
  type MarkNotificationReadResponse,
  type ProblemFieldError,
  type RegisterRequest,
  type RegisterResponse,
  type SubmitApprovalBody,
  type UpdateMemberRoleRequest,
  type UpdateMemberRoleResponse,
  type UpdateWorkItemRequest,
  type UpdateWorkItemResponse,
  type WorkItemDetailResponse,
} from '@orbitdesk/contracts';

export interface ApiClientErrorInit {
  status: number;
  code: string;
  title: string;
  detail: string;
  requestId?: string | undefined;
  errors?: readonly ProblemFieldError[] | undefined;
  retryAfterSeconds?: number | undefined;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly requestId: string | undefined;
  readonly errors: readonly ProblemFieldError[];
  readonly retryAfterSeconds: number | undefined;

  constructor(init: ApiClientErrorInit) {
    super(init.detail);
    this.name = 'ApiClientError';
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.requestId = init.requestId;
    this.errors = init.errors ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds;
  }

  getFieldErrorsMap(): Record<string, string> {
    const fieldMap: Record<string, string> = {};
    for (const err of this.errors) {
      if (fieldMap[err.field] === undefined) {
        fieldMap[err.field] = err.message;
      }
    }
    return fieldMap;
  }
}

export interface ApiRequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  parseEnvelope: (raw: unknown) => ApiSuccessEnvelope<T>;
  fetchImpl?: typeof fetch | undefined;
}

function parseRetryAfterHeader(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  return Number.parseInt(trimmed, 10);
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  const retryAfterSeconds = parseRetryAfterHeader(response.headers.get('Retry-After'));
  let rawBody: unknown = null;
  try {
    rawBody = await response.json();
  } catch {
    rawBody = null;
  }

  const parsedProblem = problemDetailsSchema.safeParse(rawBody);
  if (parsedProblem.success) {
    return new ApiClientError({
      status: parsedProblem.data.status,
      code: parsedProblem.data.code,
      title: parsedProblem.data.title,
      detail: parsedProblem.data.detail,
      requestId: parsedProblem.data.requestId,
      errors: parsedProblem.data.errors,
      retryAfterSeconds,
    });
  }

  return new ApiClientError({
    status: response.status,
    code: 'INTERNAL_SERVER_ERROR',
    title: 'Request Failed',
    detail: 'Unable to complete the request. Please try again.',
    retryAfterSeconds,
  });
}

function buildFetchInit(method: string, body?: unknown): RequestInit {
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };

  const init: RequestInit = {
    method,
    credentials: 'include',
    headers,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  return init;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions<T>,
): Promise<ApiSuccessEnvelope<T>> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(path, buildFetchInit(options.method ?? 'GET', options.body));

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const rawBody: unknown = await response.json();
  return options.parseEnvelope(rawBody);
}

export interface ApiVoidRequestOptions {
  method?: 'POST' | 'DELETE';
  body?: unknown;
  fetchImpl?: typeof fetch | undefined;
}

export async function apiVoidRequest(
  path: string,
  options: ApiVoidRequestOptions = {},
): Promise<void> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(path, buildFetchInit(options.method ?? 'POST', options.body));

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

const loginEnvelopeSchema = apiSuccessEnvelopeSchema(authResponseSchema);
const registerEnvelopeSchema = apiSuccessEnvelopeSchema(registerResponseSchema);

export function loginUser(
  input: LoginRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<AuthResponse>> {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: input,
    parseEnvelope: (raw) => loginEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function registerUser(
  input: RegisterRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<RegisterResponse>> {
  return apiRequest('/api/auth/register', {
    method: 'POST',
    body: input,
    parseEnvelope: (raw) => registerEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function getCurrentAuth(
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<AuthResponse>> {
  return apiRequest('/api/auth/me', {
    method: 'GET',
    parseEnvelope: (raw) => loginEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function logoutUser(fetchImpl?: typeof fetch): Promise<void> {
  return apiVoidRequest('/api/auth/logout', {
    method: 'POST',
    fetchImpl,
  });
}

export function createWorkspace(
  input: CreateWorkspaceRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<CreateWorkspaceResponse>> {
  return apiRequest('/api/workspaces', {
    method: 'POST',
    body: input,
    parseEnvelope: (raw) => createWorkspaceSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function listWorkspaceMembers(
  workspaceId: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListWorkspaceMembersResponse>> {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`, {
    method: 'GET',
    parseEnvelope: (raw) => listWorkspaceMembersSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  input: UpdateMemberRoleRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<UpdateMemberRoleResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: input,
      parseEnvelope: (raw) => updateMemberRoleSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function removeWorkspaceMember(
  workspaceId: string,
  userId: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  return apiVoidRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      fetchImpl,
    },
  );
}

export function listWorkspaceInvitations(
  workspaceId: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListWorkspaceInvitationsResponse>> {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`, {
    method: 'GET',
    parseEnvelope: (raw) => listWorkspaceInvitationsSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function createWorkspaceInvitation(
  workspaceId: string,
  input: CreateInvitationRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<CreateInvitationResponse>> {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`, {
    method: 'POST',
    body: input,
    parseEnvelope: (raw) => createInvitationSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  return apiVoidRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations/${encodeURIComponent(invitationId)}`,
    {
      method: 'DELETE',
      fetchImpl,
    },
  );
}

export function acceptInvitation(
  token: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<AcceptInvitationResponse>> {
  return apiRequest(`/api/invitations/${encodeURIComponent(token)}/accept`, {
    method: 'POST',
    parseEnvelope: (raw) => acceptInvitationSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      const str = String(value);
      if (str.length > 0) {
        search.set(key, str);
      }
    }
  }
  const qs = search.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

export function listWorkItems(
  workspaceId: string,
  query: ListWorkItemsQuery = {},
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListWorkItemsResponse>> {
  const qs = buildQueryString({
    kind: query.kind,
    status: query.status,
    assigneeId: query.assigneeId,
    requesterId: query.requesterId,
    q: query.q,
    cursor: query.cursor,
    limit: query.limit,
  });
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/work-items${qs}`, {
    method: 'GET',
    parseEnvelope: (raw) => listWorkItemsSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function createWorkItem(
  workspaceId: string,
  input: CreateWorkItemRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<CreateWorkItemResponse>> {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/work-items`, {
    method: 'POST',
    body: input,
    parseEnvelope: (raw) => createWorkItemSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function getWorkItemDetail(
  workspaceId: string,
  workItemId: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<WorkItemDetailResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}`,
    {
      method: 'GET',
      parseEnvelope: (raw) => workItemDetailSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function updateWorkItem(
  workspaceId: string,
  workItemId: string,
  input: UpdateWorkItemRequest,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<UpdateWorkItemResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}`,
    {
      method: 'PATCH',
      body: input,
      parseEnvelope: (raw) => updateWorkItemSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function submitApproval(
  workspaceId: string,
  workItemId: string,
  input: SubmitApprovalBody,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ApprovalActionResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/submit-approval`,
    {
      method: 'POST',
      body: input,
      parseEnvelope: (raw) => approvalActionSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function decideApproval(
  workspaceId: string,
  workItemId: string,
  input: DecideApprovalBody,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ApprovalActionResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/approval/decide`,
    {
      method: 'POST',
      body: input,
      parseEnvelope: (raw) => approvalActionSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function listComments(
  workspaceId: string,
  workItemId: string,
  query: ListCommentsQuery = {},
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListCommentsResponse>> {
  const qs = buildQueryString({ cursor: query.cursor, limit: query.limit });
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/comments${qs}`,
    {
      method: 'GET',
      parseEnvelope: (raw) => listCommentsSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function createComment(
  workspaceId: string,
  workItemId: string,
  input: CreateCommentBody,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<CreateCommentResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/comments`,
    {
      method: 'POST',
      body: input,
      parseEnvelope: (raw) => createCommentSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function createAttachment(
  workspaceId: string,
  workItemId: string,
  input: CreateAttachmentBody,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<CreateAttachmentResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/attachments`,
    {
      method: 'POST',
      body: input,
      parseEnvelope: (raw) => createAttachmentSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export async function uploadAttachmentObject(
  uploadUrl: string,
  file: File,
  fetchImpl?: typeof fetch,
): Promise<void> {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(uploadUrl, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type },
    body: file,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

export function listAuditEntries(
  workspaceId: string,
  query: ListAuditEntriesQuery = {},
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListAuditEntriesResponse>> {
  const qs = buildQueryString({
    entityType: query.entityType,
    entityId: query.entityId,
    cursor: query.cursor,
    limit: query.limit,
  });
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/audit-entries${qs}`, {
    method: 'GET',
    parseEnvelope: (raw) => listAuditEntriesSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function listNotifications(
  workspaceId: string,
  query: ListNotificationsQuery = {},
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<ListNotificationsResponse>> {
  const qs = buildQueryString({
    cursor: query.cursor,
    limit: query.limit,
  });
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/notifications${qs}`, {
    method: 'GET',
    parseEnvelope: (raw) => listNotificationsSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

export function markNotificationRead(
  workspaceId: string,
  notificationId: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<MarkNotificationReadResponse>> {
  return apiRequest(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/notifications/${encodeURIComponent(notificationId)}/read`,
    {
      method: 'POST',
      parseEnvelope: (raw) => markNotificationReadSuccessEnvelopeSchema.parse(raw),
      fetchImpl,
    },
  );
}

export function markAllNotificationsRead(
  workspaceId: string,
  fetchImpl?: typeof fetch,
): Promise<ApiSuccessEnvelope<MarkAllNotificationsReadResponse>> {
  return apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/notifications/read-all`, {
    method: 'POST',
    parseEnvelope: (raw) => markAllNotificationsReadSuccessEnvelopeSchema.parse(raw),
    fetchImpl,
  });
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function sanitizeNextRedirect(next: string | null | undefined): string | null {
  if (typeof next !== 'string' || hasControlChars(next)) {
    return null;
  }

  const trimmed = next.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\')
  ) {
    return null;
  }

  try {
    const parsed = new URL(trimmed, 'https://orbitdesk.invalid');
    if (parsed.origin !== 'https://orbitdesk.invalid') {
      return null;
    }
  } catch {
    return null;
  }

  return trimmed;
}

export interface ResolvePostAuthRedirectOptions {
  next?: string | null | undefined;
  workspaces?: readonly AuthWorkspaceSummary[] | undefined;
  lastWorkspaceSlug?: string | null | undefined;
}

export function resolvePostAuthRedirect(options: ResolvePostAuthRedirectOptions): string {
  const safeNext = sanitizeNextRedirect(options.next);
  if (safeNext !== null) {
    return safeNext;
  }

  const trimmedLastSlug = options.lastWorkspaceSlug?.trim();
  if (trimmedLastSlug !== undefined && trimmedLastSlug.length > 0) {
    return `/w/${encodeURIComponent(trimmedLastSlug)}`;
  }

  const firstWorkspaceSlug = options.workspaces?.[0]?.slug;
  if (firstWorkspaceSlug !== undefined && firstWorkspaceSlug.length > 0) {
    return `/w/${encodeURIComponent(firstWorkspaceSlug)}`;
  }

  return '/workspaces/new';
}
