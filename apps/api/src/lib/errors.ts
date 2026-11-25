import type { ProblemCode, ProblemDetails, ProblemFieldError } from '@orbitdesk/contracts';

const PROBLEM_TYPE_BASE = 'https://orbitdesk.internal/problems';

export interface ProblemMetadata {
  status: number;
  title: string;
  slug: string;
}

export const PROBLEM_METADATA: Record<ProblemCode, ProblemMetadata> = {
  VALIDATION_ERROR: { status: 422, title: 'Validation Error', slug: 'validation-error' },
  INVALID_STATUS_TRANSITION: {
    status: 422,
    title: 'Invalid Status Transition',
    slug: 'invalid-status-transition',
  },
  INVITATION_EMAIL_MISMATCH: {
    status: 422,
    title: 'Invitation Email Mismatch',
    slug: 'invitation-email-mismatch',
  },
  INVITATION_EXPIRED: { status: 422, title: 'Invitation Expired', slug: 'invitation-expired' },
  INVITATION_ALREADY_ACCEPTED: {
    status: 409,
    title: 'Invitation Already Accepted',
    slug: 'invitation-already-accepted',
  },
  UNAUTHENTICATED: { status: 401, title: 'Unauthenticated', slug: 'unauthenticated' },
  SESSION_EXPIRED: { status: 401, title: 'Session Expired', slug: 'session-expired' },
  INVALID_CREDENTIALS: { status: 401, title: 'Invalid Credentials', slug: 'invalid-credentials' },
  WORKSPACE_ACCESS_DENIED: {
    status: 403,
    title: 'Workspace Access Denied',
    slug: 'workspace-access-denied',
  },
  INSUFFICIENT_ROLE: { status: 403, title: 'Insufficient Role', slug: 'insufficient-role' },
  SELF_APPROVAL_FORBIDDEN: {
    status: 403,
    title: 'Self Approval Forbidden',
    slug: 'self-approval-forbidden',
  },
  CSRF_ORIGIN_MISMATCH: {
    status: 403,
    title: 'CSRF Origin Mismatch',
    slug: 'csrf-origin-mismatch',
  },
  RESOURCE_NOT_FOUND: { status: 404, title: 'Resource Not Found', slug: 'resource-not-found' },
  INVITATION_REVOKED: { status: 410, title: 'Invitation Revoked', slug: 'invitation-revoked' },
  CONFLICT: { status: 409, title: 'Conflict', slug: 'conflict' },
  VERSION_CONFLICT: { status: 409, title: 'Version Conflict', slug: 'version-conflict' },
  WORK_ITEM_IN_REVIEW_LOCKED: {
    status: 409,
    title: 'Work Item In Review Locked',
    slug: 'work-item-in-review-locked',
  },
  APPROVAL_ALREADY_DECIDED: {
    status: 409,
    title: 'Approval Already Decided',
    slug: 'approval-already-decided',
  },
  LAST_OWNER_PROTECTED: {
    status: 409,
    title: 'Last Owner Protected',
    slug: 'last-owner-protected',
  },
  DUPLICATE_WORKSPACE_SLUG: {
    status: 409,
    title: 'Duplicate Workspace Slug',
    slug: 'duplicate-workspace-slug',
  },
  ALREADY_WORKSPACE_MEMBER: {
    status: 409,
    title: 'Already Workspace Member',
    slug: 'already-workspace-member',
  },
  RATE_LIMIT_EXCEEDED: { status: 429, title: 'Rate Limit Exceeded', slug: 'rate-limit-exceeded' },
  INTERNAL_SERVER_ERROR: {
    status: 500,
    title: 'Internal Server Error',
    slug: 'internal-server-error',
  },
  DEPENDENCY_UNAVAILABLE: {
    status: 503,
    title: 'Dependency Unavailable',
    slug: 'dependency-unavailable',
  },
};

export interface AppErrorOptions {
  code: ProblemCode;
  detail: string;
  errors?: ProblemFieldError[];
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  readonly title: string;
  readonly type: string;
  readonly detail: string;
  readonly errors?: ProblemFieldError[];

  constructor(options: AppErrorOptions) {
    super(options.detail, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    const meta = PROBLEM_METADATA[options.code];
    this.code = options.code;
    this.status = meta.status;
    this.title = meta.title;
    this.type = `${PROBLEM_TYPE_BASE}/${meta.slug}`;
    this.detail = options.detail;
    if (options.errors !== undefined) {
      this.errors = options.errors;
    }
  }

  toProblemDetails(requestId: string): ProblemDetails {
    const base: ProblemDetails = {
      type: this.type,
      title: this.title,
      status: this.status,
      detail: this.detail,
      code: this.code,
      requestId,
    };

    if (this.errors !== undefined) {
      return {
        ...base,
        errors: this.errors,
      };
    }

    return base;
  }
}
