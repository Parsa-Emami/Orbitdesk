import { describe, expect, it } from 'vitest';
import {
  approvalSchema,
  decideApprovalBodySchema,
  submitApprovalBodySchema,
  workItemDetailResponseSchema,
} from './index.js';

const sampleApproval = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: '22222222-2222-4222-8222-222222222222',
  workItemId: '33333333-3333-4333-8333-333333333333',
  status: 'pending',
  requestedByUserId: '44444444-4444-4444-8444-444444444444',
  approverId: null,
  decidedByUserId: null,
  rationale: null,
  decidedAt: null,
  createdAt: '2026-11-25T10:00:00.000Z',
  updatedAt: '2026-11-25T10:00:00.000Z',
};

const sampleWorkItem = {
  id: sampleApproval.workItemId,
  workspaceId: sampleApproval.workspaceId,
  kind: 'request',
  status: 'in_review',
  priority: 'high',
  title: 'Upgrade staging RDS instance class',
  description: 'Need db.t4g.medium for load baseline run.',
  requesterId: sampleApproval.requestedByUserId,
  assigneeId: null,
  dueAt: null,
  version: 2,
  createdAt: '2026-11-25T09:00:00.000Z',
  updatedAt: '2026-11-25T10:00:00.000Z',
};

describe('approval contracts', () => {
  it('validates approvalSchema for pending and decided approvals', () => {
    expect(approvalSchema.parse(sampleApproval)).toEqual(sampleApproval);

    const decided = {
      ...sampleApproval,
      status: 'changes_requested',
      approverId: '55555555-5555-4555-8555-555555555555',
      decidedByUserId: '55555555-5555-4555-8555-555555555555',
      rationale: 'Add the cost estimate.',
      decidedAt: '2026-11-25T11:00:00.000Z',
    };
    expect(approvalSchema.parse(decided)).toEqual(decided);

    expect(approvalSchema.safeParse({ ...sampleApproval, status: 'unknown' }).success).toBe(false);
    expect(approvalSchema.safeParse({ ...sampleApproval, approverId: 'not-a-uuid' }).success).toBe(
      false,
    );
    expect(
      approvalSchema.safeParse({ ...sampleApproval, requestedByUserId: undefined }).success,
    ).toBe(false);
  });

  it('validates submitApprovalBodySchema with an optional or null approver', () => {
    expect(submitApprovalBodySchema.parse({ version: 1 })).toEqual({ version: 1 });
    expect(submitApprovalBodySchema.parse({ approverId: null, version: 2 })).toEqual({
      approverId: null,
      version: 2,
    });

    expect(submitApprovalBodySchema.safeParse({ approverId: null }).success).toBe(false);
    expect(submitApprovalBodySchema.safeParse({ version: 0 }).success).toBe(false);
    expect(
      submitApprovalBodySchema.safeParse({ approverId: 'not-a-uuid', version: 1 }).success,
    ).toBe(false);
  });

  it('requires a non-blank rationale for changes_requested and rejected decisions', () => {
    expect(decideApprovalBodySchema.parse({ decision: 'approved', version: 2 })).toEqual({
      decision: 'approved',
      version: 2,
    });
    expect(
      decideApprovalBodySchema.parse({ decision: 'approved', rationale: '   ', version: 2 }),
    ).toEqual({ decision: 'approved', rationale: undefined, version: 2 });

    const missingRationale = decideApprovalBodySchema.safeParse({
      decision: 'changes_requested',
      version: 2,
    });
    expect(missingRationale.success).toBe(false);
    if (!missingRationale.success) {
      expect(missingRationale.error.issues[0]?.path).toEqual(['rationale']);
    }

    expect(
      decideApprovalBodySchema.safeParse({ decision: 'rejected', rationale: '   ', version: 2 })
        .success,
    ).toBe(false);

    expect(
      decideApprovalBodySchema.parse({
        decision: 'rejected',
        rationale: '  Missing the cost estimate.  ',
        version: 2,
      }),
    ).toEqual({ decision: 'rejected', rationale: 'Missing the cost estimate.', version: 2 });

    expect(decideApprovalBodySchema.safeParse({ decision: 'maybe', version: 2 }).success).toBe(
      false,
    );
    expect(
      decideApprovalBodySchema.safeParse({
        decision: 'approved',
        rationale: 'x'.repeat(2001),
        version: 2,
      }).success,
    ).toBe(false);
  });

  it('requires an approvals array in the work item detail response', () => {
    const detail = {
      workItem: sampleWorkItem,
      approvals: [sampleApproval],
      attachments: [],
      auditEntries: [],
    };
    expect(workItemDetailResponseSchema.parse(detail)).toEqual(detail);
    expect(
      workItemDetailResponseSchema.safeParse({ workItem: sampleWorkItem, auditEntries: [] })
        .success,
    ).toBe(false);
  });
});
