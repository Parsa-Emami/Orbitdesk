import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  APPROVAL_DECISIONS,
  APPROVAL_STATUSES,
  AUDIT_ENTITY_TYPES,
  PROBLEM_CODES,
  WORK_ITEM_KINDS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORKSPACE_ROLES,
  apiSuccessEnvelopeSchema,
  approvalDecisionSchema,
  approvalStatusSchema,
  auditEntityTypeSchema,
  createResponseEnvelope,
  createResponseEnvelopeSchema,
  createSuccessEnvelope,
  problemCodeSchema,
  problemDetailsSchema,
  workItemKindSchema,
  workItemPrioritySchema,
  workItemStatusSchema,
  workspaceRoleSchema,
} from './index.js';

describe('domain enums', () => {
  it('validates workspaceRoleSchema', () => {
    for (const role of WORKSPACE_ROLES) {
      expect(workspaceRoleSchema.parse(role)).toBe(role);
    }
    expect(workspaceRoleSchema.safeParse('superadmin').success).toBe(false);
    expect(workspaceRoleSchema.safeParse('OWNER').success).toBe(false);
    expect(workspaceRoleSchema.safeParse('').success).toBe(false);
    expect(workspaceRoleSchema.safeParse(123).success).toBe(false);
  });

  it('validates workItemKindSchema', () => {
    for (const kind of WORK_ITEM_KINDS) {
      expect(workItemKindSchema.parse(kind)).toBe(kind);
    }
    expect(workItemKindSchema.safeParse('ticket').success).toBe(false);
    expect(workItemKindSchema.safeParse('issue').success).toBe(false);
    expect(workItemKindSchema.safeParse('subtask').success).toBe(false);
  });

  it('validates workItemStatusSchema', () => {
    expect(WORK_ITEM_STATUSES).toHaveLength(6);
    for (const status of WORK_ITEM_STATUSES) {
      expect(workItemStatusSchema.parse(status)).toBe(status);
    }
    expect(workItemStatusSchema.safeParse('closed').success).toBe(false);
    expect(workItemStatusSchema.safeParse('deleted').success).toBe(false);
    expect(workItemStatusSchema.safeParse('pending').success).toBe(false);
  });

  it('validates workItemPrioritySchema', () => {
    for (const priority of WORK_ITEM_PRIORITIES) {
      expect(workItemPrioritySchema.parse(priority)).toBe(priority);
    }
    expect(workItemPrioritySchema.safeParse('critical').success).toBe(false);
    expect(workItemPrioritySchema.safeParse('none').success).toBe(false);
  });

  it('validates approvalStatusSchema and approvalDecisionSchema', () => {
    for (const status of APPROVAL_STATUSES) {
      expect(approvalStatusSchema.parse(status)).toBe(status);
    }
    expect(approvalStatusSchema.safeParse('cancelled').success).toBe(false);

    for (const decision of APPROVAL_DECISIONS) {
      expect(approvalDecisionSchema.parse(decision)).toBe(decision);
    }
    expect(approvalDecisionSchema.safeParse('pending').success).toBe(false);
  });

  it('validates auditEntityTypeSchema', () => {
    for (const entityType of AUDIT_ENTITY_TYPES) {
      expect(auditEntityTypeSchema.parse(entityType)).toBe(entityType);
    }
    expect(auditEntityTypeSchema.safeParse('user').success).toBe(false);
  });
});

describe('response envelopes', () => {
  it('validates apiSuccessEnvelopeSchema and createSuccessEnvelope', () => {
    const schema = apiSuccessEnvelopeSchema(z.object({ status: z.string() }));
    const payload = createSuccessEnvelope({ status: 'ok' }, 'req_01J8Z9X2');

    expect(schema.parse(payload)).toEqual({
      data: { status: 'ok' },
      meta: { requestId: 'req_01J8Z9X2' },
    });

    expect(createResponseEnvelopeSchema).toBe(apiSuccessEnvelopeSchema);
    expect(createResponseEnvelope({ status: 'ok' }, 'req_01J8Z9X2')).toEqual(payload);
  });

  it('rejects missing or empty meta.requestId', () => {
    const schema = apiSuccessEnvelopeSchema(z.object({ status: z.string() }));

    expect(schema.safeParse({ data: { status: 'ok' }, meta: {} }).success).toBe(false);
    expect(schema.safeParse({ data: { status: 'ok' }, meta: { requestId: '' } }).success).toBe(
      false,
    );
    expect(schema.safeParse({ data: { status: 'ok' } }).success).toBe(false);
  });
});

describe('RFC 9457 Problem Details', () => {
  it('validates problemCodeSchema', () => {
    for (const code of PROBLEM_CODES) {
      expect(problemCodeSchema.parse(code)).toBe(code);
    }
    expect(problemCodeSchema.safeParse('UNKNOWN_CODE').success).toBe(false);
  });

  it('accepts valid RFC 9457 payload without errors', () => {
    const payload = {
      type: 'https://orbitdesk.dev/problems/version-conflict',
      title: 'Version Conflict',
      status: 409,
      detail: 'The work item was modified by another user.',
      code: 'VERSION_CONFLICT',
      requestId: 'req_01J8Z9X2',
    };

    expect(problemDetailsSchema.parse(payload)).toEqual(payload);
  });

  it('accepts valid RFC 9457 payload with field errors', () => {
    const payload = {
      type: 'https://orbitdesk.dev/problems/validation-error',
      title: 'Validation Error',
      status: 400,
      detail: 'Request validation failed.',
      code: 'VALIDATION_ERROR',
      requestId: 'req_01J8Z9X3',
      errors: [{ field: 'email', message: 'Invalid email address' }],
    };

    expect(problemDetailsSchema.parse(payload)).toEqual(payload);
  });

  it('rejects invalid HTTP status codes', () => {
    const base = {
      type: 'https://orbitdesk.dev/problems/validation-error',
      title: 'Validation Error',
      detail: 'Request validation failed.',
      code: 'VALIDATION_ERROR',
      requestId: 'req_01J8Z9X3',
    };

    expect(problemDetailsSchema.safeParse({ ...base, status: 200 }).success).toBe(false);
    expect(problemDetailsSchema.safeParse({ ...base, status: 399 }).success).toBe(false);
    expect(problemDetailsSchema.safeParse({ ...base, status: 600 }).success).toBe(false);
    expect(problemDetailsSchema.safeParse({ ...base, status: 409.5 }).success).toBe(false);
  });

  it('rejects missing required fields or malformed field errors', () => {
    const valid = {
      type: 'https://orbitdesk.dev/problems/validation-error',
      title: 'Validation Error',
      status: 400,
      detail: 'Request validation failed.',
      code: 'VALIDATION_ERROR',
      requestId: 'req_01J8Z9X3',
    };

    for (const key of ['type', 'title', 'status', 'detail', 'code', 'requestId'] as const) {
      const copy = Object.fromEntries(Object.entries(valid).filter(([k]) => k !== key));
      expect(problemDetailsSchema.safeParse(copy).success).toBe(false);
    }

    expect(
      problemDetailsSchema.safeParse({
        ...valid,
        errors: [{ field: '', message: '' }],
      }).success,
    ).toBe(false);
  });
});
