import {
  apiSuccessEnvelopeSchema,
  authResponseSchema,
  problemDetailsSchema,
  registerResponseSchema,
  type ApiSuccessEnvelope,
  type AuthResponse,
  type AuthWorkspaceSummary,
  type LoginRequest,
  type ProblemFieldError,
  type RegisterRequest,
  type RegisterResponse,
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

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions<T>,
): Promise<ApiSuccessEnvelope<T>> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };

  const init: RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await fetchFn(path, init);

  if (!response.ok) {
    const retryAfterSeconds = parseRetryAfterHeader(response.headers.get('Retry-After'));
    let rawBody: unknown = null;
    try {
      rawBody = await response.json();
    } catch {
      rawBody = null;
    }

    const parsedProblem = problemDetailsSchema.safeParse(rawBody);
    if (parsedProblem.success) {
      throw new ApiClientError({
        status: parsedProblem.data.status,
        code: parsedProblem.data.code,
        title: parsedProblem.data.title,
        detail: parsedProblem.data.detail,
        requestId: parsedProblem.data.requestId,
        errors: parsedProblem.data.errors,
        retryAfterSeconds,
      });
    }

    throw new ApiClientError({
      status: response.status,
      code: 'INTERNAL_SERVER_ERROR',
      title: 'Request Failed',
      detail: 'Unable to complete the request. Please try again.',
      retryAfterSeconds,
    });
  }

  const rawBody: unknown = await response.json();
  return options.parseEnvelope(rawBody);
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
