import {
  acceptInvitationSuccessEnvelopeSchema,
  apiSuccessEnvelopeSchema,
  authResponseSchema,
  createInvitationSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkspaceInvitationsSuccessEnvelopeSchema,
  listWorkspaceMembersSuccessEnvelopeSchema,
  problemDetailsSchema,
  registerResponseSchema,
  updateMemberRoleSuccessEnvelopeSchema,
  type AcceptInvitationResponse,
  type ApiSuccessEnvelope,
  type AuthResponse,
  type AuthWorkspaceSummary,
  type CreateInvitationRequest,
  type CreateInvitationResponse,
  type CreateWorkspaceRequest,
  type CreateWorkspaceResponse,
  type ListWorkspaceInvitationsResponse,
  type ListWorkspaceMembersResponse,
  type LoginRequest,
  type ProblemFieldError,
  type RegisterRequest,
  type RegisterResponse,
  type UpdateMemberRoleRequest,
  type UpdateMemberRoleResponse,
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

export interface ResolvePostAuthRedirectOptions {
  workspaces?: readonly AuthWorkspaceSummary[] | undefined;
  lastWorkspaceSlug?: string | null | undefined;
}

export function resolvePostAuthRedirect(options: ResolvePostAuthRedirectOptions): string {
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
