import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_ATTACHMENT_BYTES,
  problemDetailsSchema,
  type Approval,
  type NotificationDto,
  type WorkItem,
  type WorkspaceRole,
} from '@orbitdesk/contracts';
import type { Redis } from 'ioredis';
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import type { DbClient } from '../../apps/api/src/db/client.js';
import type { AttachmentMetadataRow, Database } from '../../apps/api/src/db/types.js';
import { AppError } from '../../apps/api/src/lib/errors.js';
import { sanitizeRequestPath } from '../../apps/api/src/lib/logger.js';
import { createRateLimitMiddleware } from '../../apps/api/src/middleware/rate-limit.js';
import { createSessionAuthMiddleware } from '../../apps/api/src/middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../apps/api/src/middleware/workspace-guard.js';
import type { AuditEntry, AuditRepo } from '../../apps/api/src/modules/identity/audit.repo.js';
import { createAuditRouter } from '../../apps/api/src/modules/identity/audit.routes.js';
import { createAuthRouter } from '../../apps/api/src/modules/identity/auth.routes.js';
import {
  hashSessionToken,
  type AuthService,
} from '../../apps/api/src/modules/identity/auth.service.js';
import { createWorkspaceInvitationRouter } from '../../apps/api/src/modules/identity/invitation.routes.js';
import { createInvitationService } from '../../apps/api/src/modules/identity/invitation.service.js';
import { createMembershipRouter } from '../../apps/api/src/modules/identity/membership.routes.js';
import { createMembershipService } from '../../apps/api/src/modules/identity/membership.service.js';
import { createWorkspaceRouter } from '../../apps/api/src/modules/identity/workspace.routes.js';
import type { WorkspaceService } from '../../apps/api/src/modules/identity/workspace.service.js';
import type { NotificationsRepo } from '../../apps/api/src/modules/notifications/notifications.repo.js';
import { createNotificationsRouter } from '../../apps/api/src/modules/notifications/notifications.routes.js';
import { createApprovalsService } from '../../apps/api/src/modules/work-items/approvals.service.js';
import { createAttachmentsService } from '../../apps/api/src/modules/work-items/attachments.service.js';
import { createCommentsService } from '../../apps/api/src/modules/work-items/comments.service.js';
import { LocalDiskStorageAdapter } from '../../apps/api/src/modules/work-items/storage-adapter.js';
import {
  createStubStorageRouter,
  createWorkItemsRouter,
} from '../../apps/api/src/modules/work-items/work-items.routes.js';
import type { WorkItemsRepo } from '../../apps/api/src/modules/work-items/work-items.repo.js';
import { createWorkItemsService } from '../../apps/api/src/modules/work-items/work-items.service.js';

const COOKIE_NAME = 'orbitdesk_session';
const ALLOWED_ORIGIN = 'http://localhost:3000';

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';

const USER_A_OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_A_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const USER_A_MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const USER_A_OTHER_MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const USER_B_OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const ITEM_A_OPEN = '33333333-3333-4333-8333-333333333331';
const ITEM_A_IN_REVIEW_BY_OWNER = '33333333-3333-4333-8333-333333333332';
const ITEM_A_IN_REVIEW_BY_ADMIN = '33333333-3333-4333-8333-333333333333';
const ITEM_A_IN_REVIEW_BY_MEMBER = '33333333-3333-4333-8333-333333333334';
const ITEM_B_SECRET = '44444444-4444-4444-8444-444444444441';

const ATT_A_ID = '55555555-5555-4555-8555-555555555551';
const ATT_B_ID = '55555555-5555-4555-8555-555555555552';
const NOTIF_A_OTHER_ID = '66666666-6666-4666-8666-666666666661';
const NOTIF_B_ID = '66666666-6666-4666-8666-666666666662';
const INV_A_ID = '77777777-7777-4777-8777-777777777771';

const TOKEN_A_OWNER = 'tok_a_owner_valid';
const TOKEN_A_ADMIN = 'tok_a_admin_valid';
const TOKEN_A_MEMBER = 'tok_a_member_valid';
const TOKEN_A_OTHER_MEMBER = 'tok_a_other_member_valid';
const TOKEN_B_OWNER = 'tok_b_owner_valid';
const TOKEN_REVOKED = 'tok_revoked_session';
const TOKEN_EXPIRED = 'tok_expired_session';

interface InMemoryUser {
  id: string;
  email: string;
  display_name: string;
}

interface InMemorySession {
  id: string;
  user_id: string;
  token_hash: string;
  revoked_at: Date | null;
  expires_at: Date;
}

interface InMemoryWorkspace {
  id: string;
  slug: string;
  name: string;
  created_by_user_id: string;
  created_at: Date;
  updated_at: Date;
}

interface InMemoryMembership {
  id: string;
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  created_at: Date;
  updated_at: Date;
}

interface InMemoryState {
  users: Map<string, InMemoryUser>;
  sessions: Map<string, InMemorySession>;
  workspaces: Map<string, InMemoryWorkspace>;
  memberships: InMemoryMembership[];
  workItems: Map<string, WorkItem>;
  approvals: Approval[];
  attachments: AttachmentMetadataRow[];
  notifications: NotificationDto[];
  auditEntries: AuditEntry[];
}

function createInitialState(): InMemoryState {
  const now = new Date('2026-11-26T10:00:00.000Z');
  const future = new Date(Date.now() + 60 * 60 * 1000);
  const past = new Date(Date.now() - 60 * 60 * 1000);

  const users = new Map<string, InMemoryUser>([
    [USER_A_OWNER, { id: USER_A_OWNER, email: 'owner-a@acme.test', display_name: 'Owner A' }],
    [USER_A_ADMIN, { id: USER_A_ADMIN, email: 'admin-a@acme.test', display_name: 'Admin A' }],
    [USER_A_MEMBER, { id: USER_A_MEMBER, email: 'member-a@acme.test', display_name: 'Member A' }],
    [
      USER_A_OTHER_MEMBER,
      { id: USER_A_OTHER_MEMBER, email: 'member2-a@acme.test', display_name: 'Member 2 A' },
    ],
    [USER_B_OWNER, { id: USER_B_OWNER, email: 'owner-b@beta.test', display_name: 'Owner B' }],
  ]);

  const makeSession = (token: string, userId: string, revokedAt: Date | null, expiresAt: Date) => ({
    id: randomUUID(),
    user_id: userId,
    token_hash: hashSessionToken(token),
    revoked_at: revokedAt,
    expires_at: expiresAt,
  });

  const sessionsList = [
    makeSession(TOKEN_A_OWNER, USER_A_OWNER, null, future),
    makeSession(TOKEN_A_ADMIN, USER_A_ADMIN, null, future),
    makeSession(TOKEN_A_MEMBER, USER_A_MEMBER, null, future),
    makeSession(TOKEN_A_OTHER_MEMBER, USER_A_OTHER_MEMBER, null, future),
    makeSession(TOKEN_B_OWNER, USER_B_OWNER, null, future),
    makeSession(TOKEN_REVOKED, USER_A_OWNER, now, future),
    makeSession(TOKEN_EXPIRED, USER_A_OWNER, null, past),
  ];

  const sessions = new Map<string, InMemorySession>(sessionsList.map((s) => [s.token_hash, s]));

  const workspaces = new Map<string, InMemoryWorkspace>([
    [
      WS_A,
      {
        id: WS_A,
        slug: 'acme-ops',
        name: 'Acme Ops',
        created_by_user_id: USER_A_OWNER,
        created_at: now,
        updated_at: now,
      },
    ],
    [
      WS_B,
      {
        id: WS_B,
        slug: 'beta-studio',
        name: 'Beta Studio',
        created_by_user_id: USER_B_OWNER,
        created_at: now,
        updated_at: now,
      },
    ],
  ]);

  const memberships: InMemoryMembership[] = [
    {
      id: randomUUID(),
      workspace_id: WS_A,
      user_id: USER_A_OWNER,
      role: 'owner',
      created_at: now,
      updated_at: now,
    },
    {
      id: randomUUID(),
      workspace_id: WS_A,
      user_id: USER_A_ADMIN,
      role: 'admin',
      created_at: now,
      updated_at: now,
    },
    {
      id: randomUUID(),
      workspace_id: WS_A,
      user_id: USER_A_MEMBER,
      role: 'member',
      created_at: now,
      updated_at: now,
    },
    {
      id: randomUUID(),
      workspace_id: WS_A,
      user_id: USER_A_OTHER_MEMBER,
      role: 'member',
      created_at: now,
      updated_at: now,
    },
    {
      id: randomUUID(),
      workspace_id: WS_B,
      user_id: USER_B_OWNER,
      role: 'owner',
      created_at: now,
      updated_at: now,
    },
  ];

  const isoNow = now.toISOString();
  const workItems = new Map<string, WorkItem>([
    [
      ITEM_A_OPEN,
      {
        id: ITEM_A_OPEN,
        workspaceId: WS_A,
        kind: 'request',
        status: 'open',
        priority: 'medium',
        title: 'Acme open item',
        description: 'Open work item in workspace A',
        requesterId: USER_A_MEMBER,
        assigneeId: null,
        dueAt: null,
        version: 1,
        createdAt: isoNow,
        updatedAt: isoNow,
      },
    ],
    [
      ITEM_A_IN_REVIEW_BY_OWNER,
      {
        id: ITEM_A_IN_REVIEW_BY_OWNER,
        workspaceId: WS_A,
        kind: 'request',
        status: 'in_review',
        priority: 'high',
        title: 'Owner requested item',
        description: 'Submitted by Owner A',
        requesterId: USER_A_OWNER,
        assigneeId: null,
        dueAt: null,
        version: 2,
        createdAt: isoNow,
        updatedAt: isoNow,
      },
    ],
    [
      ITEM_A_IN_REVIEW_BY_ADMIN,
      {
        id: ITEM_A_IN_REVIEW_BY_ADMIN,
        workspaceId: WS_A,
        kind: 'request',
        status: 'in_review',
        priority: 'high',
        title: 'Admin requested item',
        description: 'Submitted by Admin A',
        requesterId: USER_A_ADMIN,
        assigneeId: null,
        dueAt: null,
        version: 2,
        createdAt: isoNow,
        updatedAt: isoNow,
      },
    ],
    [
      ITEM_A_IN_REVIEW_BY_MEMBER,
      {
        id: ITEM_A_IN_REVIEW_BY_MEMBER,
        workspaceId: WS_A,
        kind: 'request',
        status: 'in_review',
        priority: 'high',
        title: 'Member requested item',
        description: 'Submitted by Member A',
        requesterId: USER_A_MEMBER,
        assigneeId: null,
        dueAt: null,
        version: 2,
        createdAt: isoNow,
        updatedAt: isoNow,
      },
    ],
    [
      ITEM_B_SECRET,
      {
        id: ITEM_B_SECRET,
        workspaceId: WS_B,
        kind: 'request',
        status: 'in_review',
        priority: 'urgent',
        title: 'Beta confidential roadmap secret',
        description: 'CONFIDENTIAL_BETA_DATA_999',
        requesterId: USER_B_OWNER,
        assigneeId: null,
        dueAt: null,
        version: 1,
        createdAt: isoNow,
        updatedAt: isoNow,
      },
    ],
  ]);

  const approvals: Approval[] = [
    {
      id: randomUUID(),
      workspaceId: WS_A,
      workItemId: ITEM_A_IN_REVIEW_BY_OWNER,
      requestedByUserId: USER_A_OWNER,
      approverId: USER_A_ADMIN,
      status: 'pending',
      rationale: null,
      decidedByUserId: null,
      decidedAt: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: randomUUID(),
      workspaceId: WS_A,
      workItemId: ITEM_A_IN_REVIEW_BY_ADMIN,
      requestedByUserId: USER_A_ADMIN,
      approverId: USER_A_OWNER,
      status: 'pending',
      rationale: null,
      decidedByUserId: null,
      decidedAt: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
    {
      id: randomUUID(),
      workspaceId: WS_A,
      workItemId: ITEM_A_IN_REVIEW_BY_MEMBER,
      requestedByUserId: USER_A_MEMBER,
      approverId: USER_A_ADMIN,
      status: 'pending',
      rationale: null,
      decidedByUserId: null,
      decidedAt: null,
      createdAt: isoNow,
      updatedAt: isoNow,
    },
  ];

  const attachments: AttachmentMetadataRow[] = [
    {
      id: ATT_A_ID,
      workspace_id: WS_A,
      work_item_id: ITEM_A_OPEN,
      uploaded_by_user_id: USER_A_OWNER,
      file_name: '../../evil\r\n"quoted";name.txt',
      mime_type: 'text/plain',
      byte_size: 11,
      storage_key: `${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`,
      checksum_sha256: null,
      created_at: now,
    },
    {
      id: ATT_B_ID,
      workspace_id: WS_B,
      work_item_id: ITEM_B_SECRET,
      uploaded_by_user_id: USER_B_OWNER,
      file_name: 'beta-secret.pdf',
      mime_type: 'application/pdf',
      byte_size: 16,
      storage_key: `${WS_B}_${ITEM_B_SECRET}_${ATT_B_ID}`,
      checksum_sha256: null,
      created_at: now,
    },
  ];

  const notifications: NotificationDto[] = [
    {
      id: NOTIF_A_OTHER_ID,
      workspaceId: WS_A,
      recipientUserId: USER_A_OTHER_MEMBER,
      workItemId: ITEM_A_OPEN,
      type: 'comment.created',
      title: 'Private notification for Member 2',
      body: 'Only Member 2 should see or mark this read.',
      readAt: null,
      createdAt: isoNow,
    },
    {
      id: NOTIF_B_ID,
      workspaceId: WS_B,
      recipientUserId: USER_B_OWNER,
      workItemId: ITEM_B_SECRET,
      type: 'approval.submitted',
      title: 'Beta notification',
      body: 'Beta-only notification.',
      readAt: null,
      createdAt: isoNow,
    },
  ];

  return {
    users,
    sessions,
    workspaces,
    memberships,
    workItems,
    approvals,
    attachments,
    notifications,
    auditEntries: [],
  };
}

function createInMemoryKysely(state: InMemoryState): Kysely<Database> {
  const connection: DatabaseConnection = {
    async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
      const sql = compiledQuery.sql;
      const params = compiledQuery.parameters;

      // 1. Session auth lookup
      if (sql.includes('from "sessions"') && sql.includes('inner join "users"')) {
        const tokenHash = String(params[0] ?? '');
        const session = state.sessions.get(tokenHash);
        if (session === undefined) {
          return { rows: [] };
        }
        const user = state.users.get(session.user_id);
        if (user === undefined) {
          return { rows: [] };
        }
        return {
          rows: [
            {
              session_id: session.id,
              revoked_at: session.revoked_at,
              is_expired: session.expires_at.getTime() <= Date.now(),
              user_id: user.id,
              email: user.email,
              display_name: user.display_name,
            } as unknown as R,
          ],
        };
      }

      // 2. Workspace guard lookup
      if (sql.includes('from "memberships"') && sql.includes('inner join "workspaces"')) {
        const workspaceId = String(params[0] ?? '');
        const userId = String(params[1] ?? '');
        const membership = state.memberships.find(
          (m) => m.workspace_id === workspaceId && m.user_id === userId,
        );
        const workspace = state.workspaces.get(workspaceId);
        if (membership === undefined || workspace === undefined) {
          return { rows: [] };
        }
        return {
          rows: [
            {
              workspace_id: workspace.id,
              workspace_slug: workspace.slug,
              workspace_name: workspace.name,
              workspace_created_by_user_id: workspace.created_by_user_id,
              workspace_created_at: workspace.created_at,
              workspace_updated_at: workspace.updated_at,
              membership_id: membership.id,
              membership_user_id: membership.user_id,
              membership_role: membership.role,
              membership_created_at: membership.created_at,
              membership_updated_at: membership.updated_at,
            } as unknown as R,
          ],
        };
      }

      // 3. Workspace lock (FOR UPDATE)
      if (sql.startsWith('select "id" from "workspaces" where "id" = $1')) {
        const workspaceId = String(params[0] ?? '');
        const workspace = state.workspaces.get(workspaceId);
        return { rows: workspace !== undefined ? ([{ id: workspace.id }] as unknown as R[]) : [] };
      }

      // 4. Membership list / target lookup
      if (sql.includes('from "memberships"') && sql.includes('inner join "users"')) {
        const workspaceId = String(params[0] ?? '');
        if (sql.includes('"memberships"."user_id" = $2')) {
          const userId = String(params[1] ?? '');
          const m = state.memberships.find(
            (row) => row.workspace_id === workspaceId && row.user_id === userId,
          );
          if (m === undefined) return { rows: [] };
          const u = state.users.get(m.user_id);
          if (u === undefined) return { rows: [] };
          return {
            rows: [
              {
                id: m.id,
                user_id: m.user_id,
                role: m.role,
                created_at: m.created_at,
                display_name: u.display_name,
                email: u.email,
              } as unknown as R,
            ],
          };
        }
        const rows = state.memberships
          .filter((row) => row.workspace_id === workspaceId)
          .flatMap((m) => {
            const u = state.users.get(m.user_id);
            if (u === undefined) return [];
            return [
              {
                user_id: m.user_id,
                display_name: u.display_name,
                email: u.email,
                role: m.role,
                created_at: m.created_at,
              },
            ];
          });
        return { rows: rows as unknown as R[] };
      }

      // 5. Last-Owner Guard query & direct membership target lookup (removeMember)
      if (
        sql.startsWith('select ') &&
        sql.includes('from "memberships"') &&
        sql.includes('"workspace_id" = $1') &&
        sql.includes('"user_id" = $2') &&
        !sql.includes('inner join')
      ) {
        const workspaceId = String(params[0] ?? '');
        const userId = String(params[1] ?? '');
        const m = state.memberships.find(
          (row) => row.workspace_id === workspaceId && row.user_id === userId,
        );
        return { rows: m !== undefined ? ([{ id: m.id, role: m.role }] as unknown as R[]) : [] };
      }

      if (
        sql.includes('from "memberships"') &&
        sql.includes('"workspace_id" = $1') &&
        sql.includes('"role" = $2')
      ) {
        const workspaceId = String(params[0] ?? '');
        const role = String(params[1] ?? '');
        const owners = state.memberships
          .filter((m) => m.workspace_id === workspaceId && m.role === role)
          .map((m) => ({ id: m.id }));
        return { rows: owners as unknown as R[] };
      }

      // 6. Update membership role
      if (sql.startsWith('update "memberships"')) {
        const newRole = params[0] as WorkspaceRole;
        const workspaceId = String(params[1] ?? '');
        const userId = String(params[2] ?? '');
        const m = state.memberships.find(
          (row) => row.workspace_id === workspaceId && row.user_id === userId,
        );
        if (m === undefined) return { rows: [] };
        m.role = newRole;
        m.updated_at = new Date();
        return { rows: [m as unknown as R] };
      }

      // 7. Delete membership
      if (sql.startsWith('delete from "memberships"')) {
        const workspaceId = String(params[0] ?? '');
        const userId = String(params[1] ?? '');
        const idx = state.memberships.findIndex(
          (row) => row.workspace_id === workspaceId && row.user_id === userId,
        );
        if (idx >= 0) {
          state.memberships.splice(idx, 1);
        }
        return { rows: [] };
      }

      // 8. Attachment metadata queries
      if (sql.includes('from "attachment_metadata"')) {
        if (sql.includes('"storage_key" = $1')) {
          const storageKey = String(params[0] ?? '');
          const row = state.attachments.find((a) => a.storage_key === storageKey);
          return { rows: row !== undefined ? ([row] as unknown as R[]) : [] };
        }
        if (
          sql.includes('"workspace_id" = $1') &&
          sql.includes('"work_item_id" = $2') &&
          sql.includes('"id" = $3')
        ) {
          const workspaceId = String(params[0] ?? '');
          const workItemId = String(params[1] ?? '');
          const attachmentId = String(params[2] ?? '');
          const row = state.attachments.find(
            (a) =>
              a.workspace_id === workspaceId &&
              a.work_item_id === workItemId &&
              a.id === attachmentId,
          );
          return { rows: row !== undefined ? ([row] as unknown as R[]) : [] };
        }
        if (sql.includes('"workspace_id" = $1') && sql.includes('"work_item_id" = $2')) {
          const workspaceId = String(params[0] ?? '');
          const workItemId = String(params[1] ?? '');
          const rows = state.attachments.filter(
            (a) => a.workspace_id === workspaceId && a.work_item_id === workItemId,
          );
          return { rows: rows as unknown as R[] };
        }
      }

      if (sql.startsWith('update "attachment_metadata"')) {
        const checksum = String(params[0] ?? '');
        const workspaceId = String(params[1] ?? '');
        const id = String(params[2] ?? '');
        const row = state.attachments.find((a) => a.workspace_id === workspaceId && a.id === id);
        if (row !== undefined) {
          row.checksum_sha256 = checksum;
        }
        return { rows: [] };
      }

      // 9. Audit entry insert
      if (sql.startsWith('insert into "audit_entries"')) {
        const entry: AuditEntry = {
          id: randomUUID(),
          workspaceId: String(params[0] ?? ''),
          actorUserId: String(params[1] ?? ''),
          entityType: params[2] as AuditEntry['entityType'],
          entityId: String(params[3] ?? ''),
          action: String(params[4] ?? ''),
          metadata: {},
          createdAt: new Date(),
        };
        state.auditEntries.push(entry);
        return {
          rows: [
            {
              id: entry.id,
              workspace_id: entry.workspaceId,
              actor_user_id: entry.actorUserId,
              entity_type: entry.entityType,
              entity_id: entry.entityId,
              action: entry.action,
              metadata: entry.metadata,
              created_at: entry.createdAt,
            } as unknown as R,
          ],
        };
      }

      // 10. Invitations / Comments / Cleanup updates
      if (
        sql.includes('from "invitations"') ||
        sql.includes('from "comments"') ||
        sql.startsWith('update "approvals"') ||
        sql.startsWith('update "work_items"')
      ) {
        return { rows: [] };
      }

      return { rows: [] };
    },
    async *streamQuery() {
      // Unused in tests
    },
  };

  const driver: Driver = {
    async init() {},
    async acquireConnection() {
      return connection;
    },
    async beginTransaction() {},
    async commitTransaction() {},
    async rollbackTransaction() {},
    async releaseConnection() {},
    async destroy() {},
  };

  return new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}

function createInMemoryRedisRateLimiterStub(options?: { shouldFail?: () => boolean }): Redis {
  const buckets = new Map<string, Array<{ score: number; member: string }>>();

  const stub = {
    status: 'ready',
    async connect() {},
    async eval(
      _script: string,
      _numKeys: number,
      key: string,
      nowStr: string,
      windowMsStr: string,
      maxRequestsStr: string,
      member: string,
    ) {
      if (options?.shouldFail?.() === true) {
        throw new Error('Redis connection lost');
      }
      const now = Number(nowStr);
      const windowMs = Number(windowMsStr);
      const maxRequests = Number(maxRequestsStr);

      const entries = (buckets.get(key) ?? []).filter((e) => e.score > now - windowMs);
      if (entries.length >= maxRequests) {
        const oldestScore = entries[0]?.score ?? now;
        const retryAfterMs = Math.max(1000, oldestScore + windowMs - now);
        buckets.set(key, entries);
        return [0, entries.length, retryAfterMs];
      }

      entries.push({ score: now, member });
      buckets.set(key, entries);
      return [1, entries.length, 0];
    },
  };

  return stub as unknown as Redis;
}

describe('Negative Security Suite: HTTP, Session, CSRF, RBAC, Storage & Rate Limit Boundaries', () => {
  let state: InMemoryState;
  let storageDir: string;
  let storageAdapter: LocalDiskStorageAdapter;
  let redisShouldFail = false;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'orbitdesk-sec-storage-'));
    storageAdapter = new LocalDiskStorageAdapter(storageDir);
  });

  afterAll(async () => {
    await rm(storageDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    state = createInitialState();
    redisShouldFail = false;
    await storageAdapter.putObject(
      `${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`,
      Buffer.from('hello world'),
    );
    await storageAdapter.putObject(
      `${WS_B}_${ITEM_B_SECRET}_${ATT_B_ID}`,
      Buffer.from('BETA_SECRET_BLOB'),
    );

    const db = createInMemoryKysely(state) as unknown as DbClient['db'];

    const workItemsRepo: WorkItemsRepo = {
      async insert(workspaceId, input) {
        const now = new Date().toISOString();
        const item: WorkItem = {
          id: randomUUID(),
          workspaceId,
          kind: input.kind,
          status: 'open',
          priority: input.priority,
          title: input.title,
          description: input.description,
          requesterId: input.requesterId,
          assigneeId: input.assigneeId,
          dueAt: input.dueAt !== null ? input.dueAt.toISOString() : null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        state.workItems.set(item.id, item);
        return item;
      },
      async findById(workspaceId, workItemId) {
        const item = state.workItems.get(workItemId);
        return item !== undefined && item.workspaceId === workspaceId ? item : undefined;
      },
      async findByIdForUpdate(workspaceId, workItemId) {
        const item = state.workItems.get(workItemId);
        return item !== undefined && item.workspaceId === workspaceId ? item : undefined;
      },
      async updateWithVersion(workspaceId, workItemId, expectedVersion, values) {
        const item = state.workItems.get(workItemId);
        if (
          item === undefined ||
          item.workspaceId !== workspaceId ||
          item.version !== expectedVersion
        ) {
          return undefined;
        }
        const updated: WorkItem = {
          ...item,
          title: values.title,
          description: values.description,
          status: values.status,
          priority: values.priority,
          assigneeId: values.assigneeId,
          dueAt: values.dueAt !== null ? values.dueAt.toISOString() : null,
          version: item.version + 1,
          updatedAt: new Date().toISOString(),
        };
        state.workItems.set(workItemId, updated);
        return updated;
      },
      async list(workspaceId, filters) {
        const items = [...state.workItems.values()].filter((i) => {
          if (i.workspaceId !== workspaceId) return false;
          if (filters?.q !== undefined) {
            const needle = filters.q.toLowerCase();
            return (
              i.title.toLowerCase().includes(needle) || i.description.toLowerCase().includes(needle)
            );
          }
          return true;
        });
        return { items, nextCursor: null };
      },
      async listApprovals(workspaceId, workItemId) {
        return state.approvals.filter(
          (a) => a.workspaceId === workspaceId && a.workItemId === workItemId,
        );
      },
      async insertApproval(workspaceId, input) {
        const now = new Date().toISOString();
        const approval: Approval = {
          id: randomUUID(),
          workspaceId,
          workItemId: input.workItemId,
          requestedByUserId: input.requestedByUserId,
          approverId: input.approverId,
          status: 'pending',
          rationale: null,
          decidedByUserId: null,
          decidedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        state.approvals.push(approval);
        return approval;
      },
      async decidePendingApproval() {
        return undefined;
      },
      async listApproverCandidateIds() {
        return [];
      },
      async isWorkspaceMember(workspaceId, userId) {
        return state.memberships.some(
          (m) => m.workspace_id === workspaceId && m.user_id === userId,
        );
      },
    };

    const auditRepo: AuditRepo = {
      async insert(input) {
        const entry: AuditEntry = {
          id: randomUUID(),
          workspaceId: input.workspaceId,
          actorUserId: input.actorUserId,
          entityType: input.entityType,
          entityId: input.entityId,
          action: input.action,
          metadata: input.metadata ?? {},
          createdAt: new Date(),
        };
        state.auditEntries.push(entry);
        return entry;
      },
      async listByWorkspace(workspaceId) {
        return state.auditEntries.filter((e) => e.workspaceId === workspaceId);
      },
    };

    const notificationsRepo: NotificationsRepo = {
      async listByRecipient(workspaceId, recipientUserId) {
        return state.notifications.filter(
          (n) => n.workspaceId === workspaceId && n.recipientUserId === recipientUserId,
        );
      },
      async countUnread(workspaceId, recipientUserId) {
        return state.notifications.filter(
          (n) =>
            n.workspaceId === workspaceId &&
            n.recipientUserId === recipientUserId &&
            n.readAt === null,
        ).length;
      },
      async markRead(workspaceId, recipientUserId, notificationId) {
        const target = state.notifications.find(
          (n) =>
            n.workspaceId === workspaceId &&
            n.recipientUserId === recipientUserId &&
            n.id === notificationId,
        );
        if (target === undefined) return null;
        target.readAt = new Date().toISOString();
        const unreadCount = await this.countUnread(workspaceId, recipientUserId);
        return { notification: target, unreadCount };
      },
      async markAllRead(workspaceId, recipientUserId) {
        let markedCount = 0;
        for (const n of state.notifications) {
          if (
            n.workspaceId === workspaceId &&
            n.recipientUserId === recipientUserId &&
            n.readAt === null
          ) {
            n.readAt = new Date().toISOString();
            markedCount += 1;
          }
        }
        return { markedCount, unreadCount: 0 };
      },
    };

    const authService: AuthService = {
      async register() {
        throw new AppError({ code: 'CONFLICT', detail: 'Unused in this test.' });
      },
      async login() {
        throw new AppError({
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password.',
        });
      },
      async logout() {},
      async getMe(user) {
        return {
          user,
          workspaces: [],
        };
      },
    };

    const workspaceService: WorkspaceService = {
      async createWorkspace() {
        throw new AppError({ code: 'INTERNAL_SERVER_ERROR', detail: 'Unused in this test.' });
      },
      async listUserWorkspaces() {
        return [];
      },
    };

    const requireSession = createSessionAuthMiddleware({ db, cookieName: COOKIE_NAME });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({ db });
    const membershipService = createMembershipService({ db });
    const invitationService = createInvitationService({ db });
    const workItemsService = createWorkItemsService({ db, workItemsRepo, auditRepo });
    const approvalsService = createApprovalsService({ db, workItemsRepo });
    const commentsService = createCommentsService({ db, workItemsRepo });
    const attachmentsService = createAttachmentsService({ db, storageAdapter, workItemsRepo });
    const loginRateLimiter = createRateLimitMiddleware({
      redis: createInMemoryRedisRateLimiterStub({ shouldFail: () => redisShouldFail }),
      keyPrefix: 'ratelimit:sec:login',
      windowMs: 60_000,
      maxRequests: 3,
    });

    app = createApp({
      allowedOrigins: [ALLOWED_ORIGIN],
      enableApiDocs: false,
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      registerRoutes: (expressApp) => {
        expressApp.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession,
            cookieName: COOKIE_NAME,
            sessionTtlHours: 24,
            isProduction: false,
            loginRateLimiter,
          }),
        );

        expressApp.use(
          '/api/workspaces',
          createWorkspaceRouter({
            workspaceService,
            requireSession,
            requireWorkspaceMember,
            registerWorkspaceRoutes: (scopedRouter) => {
              scopedRouter.use('/members', createMembershipRouter({ membershipService }));
              scopedRouter.use(
                '/invitations',
                createWorkspaceInvitationRouter({ invitationService, includeRawToken: false }),
              );
              scopedRouter.use(
                '/work-items',
                createWorkItemsRouter({
                  workItemsService,
                  approvalsService,
                  commentsService,
                  attachmentsService,
                }),
              );
              scopedRouter.use('/audit-entries', createAuditRouter({ auditRepo }));
              scopedRouter.use('/notifications', createNotificationsRouter({ notificationsRepo }));
            },
          }),
        );

        expressApp.use(
          '/api/storage/stub',
          createStubStorageRouter({ attachmentsService, requireSession }),
        );
      },
    });
  });

  function assertProblem(res: request.Response, status: number, code: string): void {
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const parsed = problemDetailsSchema.parse(res.body);
    expect(parsed.status).toBe(status);
    expect(parsed.code).toBe(code);
    expect(JSON.stringify(res.body)).not.toContain('Error:');
    expect(JSON.stringify(res.body)).not.toContain('CONFIDENTIAL_BETA_DATA_999');
  }

  describe('1. Cross-Workspace IDOR & URL-Scoping Denial (403 / 404)', () => {
    it('denies Workspace A member across all Workspace B endpoints with 403 WORKSPACE_ACCESS_DENIED', async () => {
      const cookie = `${COOKIE_NAME}=${TOKEN_A_OWNER}`;

      const calls: Array<Promise<request.Response>> = [
        request(app).get(`/api/workspaces/${WS_B}/work-items?q=secret`).set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/work-items`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ kind: 'task', title: 'Probe', description: 'Probe' }),
        request(app)
          .get(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}`)
          .set('Cookie', cookie),
        request(app)
          .patch(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ version: 1, title: 'Hijack' }),
        request(app)
          .get(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/comments`)
          .set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/comments`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ body: 'Cross-tenant comment' }),
        request(app)
          .post(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/attachments`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ fileName: 'probe.txt', mimeType: 'text/plain', byteSize: 5 }),
        request(app)
          .get(
            `/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/attachments/${ATT_B_ID}/download`,
          )
          .set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ version: 1 }),
        request(app)
          .post(`/api/workspaces/${WS_B}/work-items/${ITEM_B_SECRET}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ version: 1, decision: 'approved' }),
        request(app).get(`/api/workspaces/${WS_B}/notifications`).set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/notifications/${NOTIF_B_ID}/read`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/notifications/read-all`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie),
        request(app).get(`/api/workspaces/${WS_B}/members`).set('Cookie', cookie),
        request(app)
          .patch(`/api/workspaces/${WS_B}/members/${USER_B_OWNER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ role: 'member' }),
        request(app)
          .delete(`/api/workspaces/${WS_B}/members/${USER_B_OWNER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie),
        request(app).get(`/api/workspaces/${WS_B}/invitations`).set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_B}/invitations`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ email: 'attacker@evil.test', role: 'admin' }),
        request(app).get(`/api/workspaces/${WS_B}/audit-entries`).set('Cookie', cookie),
      ];

      const responses = await Promise.all(calls);
      for (const res of responses) {
        assertProblem(res, 403, 'WORKSPACE_ACCESS_DENIED');
      }
    });

    it('returns 404 RESOURCE_NOT_FOUND when addressing Workspace B entities under Workspace A URL', async () => {
      const cookie = `${COOKIE_NAME}=${TOKEN_A_OWNER}`;

      const responses = await Promise.all([
        request(app)
          .get(`/api/workspaces/${WS_A}/work-items/${ITEM_B_SECRET}`)
          .set('Cookie', cookie),
        request(app)
          .get(`/api/workspaces/${WS_A}/work-items/${ITEM_B_SECRET}/comments`)
          .set('Cookie', cookie),
        request(app)
          .get(
            `/api/workspaces/${WS_A}/work-items/${ITEM_B_SECRET}/attachments/${ATT_B_ID}/download`,
          )
          .set('Cookie', cookie),
        request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_B_SECRET}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ version: 1 }),
        request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_B_SECRET}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ version: 1, decision: 'approved' }),
      ]);

      for (const res of responses) {
        assertProblem(res, 404, 'RESOURCE_NOT_FOUND');
      }
    });

    it('denies cross-user notification read (404) and cross-workspace stub storage upload (403)', async () => {
      const cookie = `${COOKIE_NAME}=${TOKEN_A_MEMBER}`;

      const notifRes = await request(app)
        .post(`/api/workspaces/${WS_A}/notifications/${NOTIF_A_OTHER_ID}/read`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie);
      assertProblem(notifRes, 404, 'RESOURCE_NOT_FOUND');

      const stubUploadRes = await request(app)
        .put(`/api/storage/stub/${WS_B}_${ITEM_B_SECRET}_${ATT_B_ID}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from('overwrite attempt'));
      assertProblem(stubUploadRes, 403, 'WORKSPACE_ACCESS_DENIED');
    });
  });

  describe('2. Unauthenticated (401) & Tampered / Revoked / Expired Session Cookies', () => {
    it('rejects missing, empty, tampered, revoked, and expired session cookies', async () => {
      const missingRes = await request(app).get(`/api/workspaces/${WS_A}/work-items`);
      assertProblem(missingRes, 401, 'UNAUTHENTICATED');

      const emptyRes = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', `${COOKIE_NAME}=`);
      assertProblem(emptyRes, 401, 'UNAUTHENTICATED');

      const tamperedRes = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', `${COOKIE_NAME}=forged_random_token_123456`);
      assertProblem(tamperedRes, 401, 'UNAUTHENTICATED');

      const revokedRes = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', `${COOKIE_NAME}=${TOKEN_REVOKED}`);
      assertProblem(revokedRes, 401, 'UNAUTHENTICATED');

      const expiredRes = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', `${COOKIE_NAME}=${TOKEN_EXPIRED}`);
      assertProblem(expiredRes, 401, 'SESSION_EXPIRED');
    });
  });

  describe('3. CSRF Origin Check (403), Security Headers & Token Redaction', () => {
    it('rejects untrusted, null, or missing Origin/Referer on mutating methods and permits safe/trusted calls', async () => {
      const cookie = `${COOKIE_NAME}=${TOKEN_A_OWNER}`;

      const badOriginPost = await request(app)
        .post(`/api/workspaces/${WS_A}/work-items`)
        .set('Origin', 'https://attacker.example')
        .set('Cookie', cookie)
        .send({ kind: 'task', title: 'CSRF', description: 'CSRF' });
      assertProblem(badOriginPost, 403, 'CSRF_ORIGIN_MISMATCH');

      const nullOriginPatch = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', 'null')
        .set('Cookie', cookie)
        .send({ version: 1, title: 'CSRF' });
      assertProblem(nullOriginPatch, 403, 'CSRF_ORIGIN_MISMATCH');

      const badRefererPut = await request(app)
        .put(`/api/storage/stub/${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`)
        .set('Referer', 'https://evil.example/phish')
        .set('Cookie', cookie)
        .send(Buffer.from('csrf'));
      assertProblem(badRefererPut, 403, 'CSRF_ORIGIN_MISMATCH');

      const missingBothDelete = await request(app)
        .delete(`/api/workspaces/${WS_A}/members/${USER_A_MEMBER}`)
        .set('Cookie', cookie);
      assertProblem(missingBothDelete, 403, 'CSRF_ORIGIN_MISMATCH');

      // Safe GET without Origin succeeds
      const safeGet = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', cookie);
      expect(safeGet.status).toBe(200);
      expect(safeGet.headers['x-powered-by']).toBeUndefined();
      expect(safeGet.headers['x-content-type-options']).toBe('nosniff');
      expect(safeGet.headers['x-frame-options']).toBeDefined();

      // Mutating POST with allowed Origin passes CSRF
      const trustedOriginPost = await request(app)
        .post(`/api/workspaces/${WS_A}/notifications/read-all`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie);
      expect(trustedOriginPost.status).toBe(200);

      // Mutating POST with allowed Referer (when Origin absent) passes CSRF
      const trustedRefererPost = await request(app)
        .post(`/api/workspaces/${WS_A}/notifications/read-all`)
        .set('Referer', `${ALLOWED_ORIGIN}/w/acme-ops/work-items`)
        .set('Cookie', cookie);
      expect(trustedRefererPost.status).toBe(200);

      // /api/docs disabled when enableApiDocs: false
      const docsRes = await request(app).get('/api/docs');
      assertProblem(docsRes, 404, 'RESOURCE_NOT_FOUND');

      // Invitation raw token redaction in request paths
      expect(sanitizeRequestPath('/api/invitations/raw_secret_token_123/accept?foo=1')).toBe(
        '/api/invitations/[REDACTED]/accept?foo=1',
      );
    });
  });

  describe('4. Privilege Escalation, Self-Approval, Last-Owner & in_review Lock', () => {
    it('blocks Member from Owner/Admin routes and blocks Admin from Owner-only governance', async () => {
      const memberCookie = `${COOKIE_NAME}=${TOKEN_A_MEMBER}`;
      const adminCookie = `${COOKIE_NAME}=${TOKEN_A_ADMIN}`;

      const memberDenied = await Promise.all([
        request(app).get(`/api/workspaces/${WS_A}/invitations`).set('Cookie', memberCookie),
        request(app)
          .post(`/api/workspaces/${WS_A}/invitations`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', memberCookie)
          .send({ email: 'new@acme.test', role: 'member' }),
        request(app)
          .delete(`/api/workspaces/${WS_A}/invitations/${INV_A_ID}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', memberCookie),
        request(app)
          .patch(`/api/workspaces/${WS_A}/members/${USER_A_OTHER_MEMBER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', memberCookie)
          .send({ role: 'admin' }),
        request(app)
          .delete(`/api/workspaces/${WS_A}/members/${USER_A_OTHER_MEMBER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', memberCookie),
      ]);
      for (const res of memberDenied) {
        assertProblem(res, 403, 'INSUFFICIENT_ROLE');
      }

      const adminDenied = await Promise.all([
        request(app)
          .patch(`/api/workspaces/${WS_A}/members/${USER_A_MEMBER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', adminCookie)
          .send({ role: 'owner' }),
        request(app)
          .patch(`/api/workspaces/${WS_A}/members/${USER_A_OWNER}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', adminCookie)
          .send({ role: 'member' }),
        request(app)
          .post(`/api/workspaces/${WS_A}/invitations`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', adminCookie)
          .send({ email: 'co-owner@acme.test', role: 'owner' }),
      ]);
      for (const res of adminDenied) {
        assertProblem(res, 403, 'INSUFFICIENT_ROLE');
      }
    });

    it('forbids self-approval for Owner, Admin, and Member, and blocks non-designated Member decisions', async () => {
      // Submit with requester as approver -> 403 SELF_APPROVAL_FORBIDDEN
      const selfSubmit = await request(app)
        .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}/submit-approval`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', `${COOKIE_NAME}=${TOKEN_A_MEMBER}`)
        .send({ version: 1, approverId: USER_A_MEMBER });
      assertProblem(selfSubmit, 403, 'SELF_APPROVAL_FORBIDDEN');

      // Decide own work item as Owner, Admin, and Member -> 403 SELF_APPROVAL_FORBIDDEN
      const selfDecides = await Promise.all([
        request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_IN_REVIEW_BY_OWNER}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', `${COOKIE_NAME}=${TOKEN_A_OWNER}`)
          .send({ version: 2, decision: 'approved' }),
        request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_IN_REVIEW_BY_ADMIN}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', `${COOKIE_NAME}=${TOKEN_A_ADMIN}`)
          .send({ version: 2, decision: 'approved' }),
        request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_IN_REVIEW_BY_MEMBER}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', `${COOKIE_NAME}=${TOKEN_A_MEMBER}`)
          .send({ version: 2, decision: 'approved' }),
      ]);
      for (const res of selfDecides) {
        assertProblem(res, 403, 'SELF_APPROVAL_FORBIDDEN');
      }

      // Non-designated Member attempting to decide -> 403 INSUFFICIENT_ROLE
      const nonDesignatedRes = await request(app)
        .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_IN_REVIEW_BY_OWNER}/approval/decide`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', `${COOKIE_NAME}=${TOKEN_A_OTHER_MEMBER}`)
        .send({ version: 2, decision: 'approved' });
      assertProblem(nonDesignatedRes, 403, 'INSUFFICIENT_ROLE');
    });

    it('enforces immediate mid-session downgrade/removal, Last-Owner Guard (409), and in_review lock (409/422)', async () => {
      const ownerCookie = `${COOKIE_NAME}=${TOKEN_A_OWNER}`;
      const adminCookie = `${COOKIE_NAME}=${TOKEN_A_ADMIN}`;

      // Admin initially has access to GET /invitations
      const beforeDowngrade = await request(app)
        .get(`/api/workspaces/${WS_A}/invitations`)
        .set('Cookie', adminCookie);
      expect(beforeDowngrade.status).toBe(200);

      // Owner downgrades Admin -> Member
      const downgradeRes = await request(app)
        .patch(`/api/workspaces/${WS_A}/members/${USER_A_ADMIN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ role: 'member' });
      expect(downgradeRes.status).toBe(200);

      // Very next request with same Admin session cookie is denied with 403 INSUFFICIENT_ROLE
      const afterDowngrade = await request(app)
        .get(`/api/workspaces/${WS_A}/invitations`)
        .set('Cookie', adminCookie);
      assertProblem(afterDowngrade, 403, 'INSUFFICIENT_ROLE');

      // Owner removes the downgraded member -> next request returns 403 WORKSPACE_ACCESS_DENIED
      const removeRes = await request(app)
        .delete(`/api/workspaces/${WS_A}/members/${USER_A_ADMIN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie);
      expect(removeRes.status).toBe(204);

      const afterRemoval = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items`)
        .set('Cookie', adminCookie);
      assertProblem(afterRemoval, 403, 'WORKSPACE_ACCESS_DENIED');

      // Last-Owner Guard: sole Owner cannot demote or remove self
      const demoteLastOwner = await request(app)
        .patch(`/api/workspaces/${WS_A}/members/${USER_A_OWNER}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ role: 'admin' });
      assertProblem(demoteLastOwner, 409, 'LAST_OWNER_PROTECTED');

      const removeLastOwner = await request(app)
        .delete(`/api/workspaces/${WS_A}/members/${USER_A_OWNER}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie);
      assertProblem(removeLastOwner, 409, 'LAST_OWNER_PROTECTED');

      // in_review PATCH lock (409) & invalid direct status transitions (422)
      const patchInReview = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_IN_REVIEW_BY_OWNER}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ version: 2, title: 'Tampered while in review' });
      assertProblem(patchInReview, 409, 'WORK_ITEM_IN_REVIEW_LOCKED');

      const directToInReview = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ version: 1, status: 'in_review' });
      assertProblem(directToInReview, 422, 'INVALID_STATUS_TRANSITION');

      const directToCompleted = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ version: 1, status: 'completed' });
      assertProblem(directToCompleted, 422, 'INVALID_STATUS_TRANSITION');

      // Non-requester, non-assignee Member cannot mutate or cancel another member's item -> 403 INSUFFICIENT_ROLE
      const otherMemberCookie = `${COOKIE_NAME}=${TOKEN_A_OTHER_MEMBER}`;
      const memberTamperOther = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', otherMemberCookie)
        .send({ version: 1, status: 'cancelled' });
      assertProblem(memberTamperOther, 403, 'INSUFFICIENT_ROLE');

      // Request moved to in_progress still cannot bypass approval via PATCH -> completed (422)
      const startOpenRequest = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ version: 1, status: 'in_progress' });
      expect(startOpenRequest.status).toBe(200);

      const bypassRequestApproval = await request(app)
        .patch(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerCookie)
        .send({ version: 2, status: 'completed' });
      assertProblem(bypassRequestApproval, 422, 'INVALID_STATUS_TRANSITION');
    });
  });

  describe('5. Attachment Validation, Path Traversal, Download Headers & Rate Limiting', () => {
    it('rejects disallowed MIME types, invalid sizes, path traversal keys, and oversized payloads', async () => {
      const cookie = `${COOKIE_NAME}=${TOKEN_A_OWNER}`;

      for (const mimeType of ['text/html', 'image/svg+xml', 'application/x-msdownload']) {
        const res = await request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}/attachments`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ fileName: 'evil.file', mimeType, byteSize: 100 });
        assertProblem(res, 422, 'VALIDATION_ERROR');
      }

      for (const byteSize of [0, -5, MAX_ATTACHMENT_BYTES + 1]) {
        const res = await request(app)
          .post(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}/attachments`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .send({ fileName: 'report.pdf', mimeType: 'application/pdf', byteSize });
        assertProblem(res, 422, 'VALIDATION_ERROR');
      }

      for (const badPath of [
        '/api/storage/stub/..%2F..%2Fetc%2Fpasswd',
        '/api/storage/stub/nested/segment',
        '/api/storage/stub/.dotfile',
      ]) {
        const res = await request(app)
          .put(badPath)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', cookie)
          .set('Content-Type', 'application/octet-stream')
          .send(Buffer.from('traversal'));
        assertProblem(res, 400, 'INVALID_STORAGE_KEY');
      }

      const emptyUpload = await request(app)
        .put(`/api/storage/stub/${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.alloc(0));
      assertProblem(emptyUpload, 422, 'VALIDATION_ERROR');

      const oversizedUpload = await request(app)
        .put(`/api/storage/stub/${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x61));
      assertProblem(oversizedUpload, 413, 'PAYLOAD_TOO_LARGE');

      // Storage root only contains the 2 legitimate objects (no escaped or traversal files)
      const files = await readdir(storageDir);
      expect(files.sort()).toEqual(
        [`${WS_A}_${ITEM_A_OPEN}_${ATT_A_ID}`, `${WS_B}_${ITEM_B_SECRET}_${ATT_B_ID}`].sort(),
      );

      // Download enforces Content-Disposition: attachment (stripping ../, CR/LF, quotes, ;) + nosniff
      const downloadRes = await request(app)
        .get(`/api/workspaces/${WS_A}/work-items/${ITEM_A_OPEN}/attachments/${ATT_A_ID}/download`)
        .set('Cookie', cookie);
      expect(downloadRes.status).toBe(200);
      expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
      const disposition = downloadRes.headers['content-disposition'];
      expect(disposition).toMatch(/^attachment; filename="/);
      expect(disposition).not.toContain('..');
      expect(disposition).not.toContain('\r');
      expect(disposition).not.toContain('\n');
      expect(disposition).toContain('filename="evil_quoted__name.txt"');
    });

    it('enforces sliding-window rate limiting (429 + Retry-After) and fails closed (503) on Redis error', async () => {
      for (let i = 1; i <= 3; i += 1) {
        const res = await request(app)
          .post('/api/auth/login')
          .set('Origin', ALLOWED_ORIGIN)
          .send({ email: 'owner-a@acme.test', password: 'WrongPassword123!' });
        expect(res.status).toBe(401);
        expect(res.headers['x-ratelimit-limit']).toBe('3');
        expect(res.headers['x-ratelimit-remaining']).toBe(String(3 - i));
      }

      const throttled = await request(app)
        .post('/api/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ email: 'owner-a@acme.test', password: 'WrongPassword123!' });
      assertProblem(throttled, 429, 'RATE_LIMIT_EXCEEDED');
      expect(throttled.headers['x-ratelimit-remaining']).toBe('0');
      expect(Number(throttled.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      redisShouldFail = true;
      const failClosed = await request(app)
        .post('/api/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ email: 'owner-a@acme.test', password: 'WrongPassword123!' });
      assertProblem(failClosed, 503, 'DEPENDENCY_UNAVAILABLE');
    });
  });
});
