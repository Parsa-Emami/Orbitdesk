import type {
  ApprovalStatus,
  WorkItemKind,
  WorkItemPriority,
  WorkItemStatus,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database } from './types.js';
import { hashPassword } from '../modules/identity/password.js';

const DEFAULT_SEED_PASSWORD = 'Orbitdesk-Seed-Password-2026!';

interface SeedUserSpec {
  id: string;
  email: string;
  displayName: string;
}

interface SeedWorkspaceSpec {
  id: string;
  slug: string;
  name: string;
  createdByUserId: string;
}

interface SeedMembershipSpec {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

interface SeedWorkItemSpec {
  id: string;
  workspaceId: string;
  kind: WorkItemKind;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  title: string;
  description: string;
  requesterId: string;
  assigneeId: string | null;
}

interface SeedApprovalSpec {
  id: string;
  workspaceId: string;
  workItemId: string;
  status: ApprovalStatus;
  requestedByUserId: string;
  approverId: string | null;
}

export interface SeedSummary {
  workspaces: string[];
  usersCount: number;
  workItemsCount: number;
}

const SEED_USERS: readonly SeedUserSpec[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'alice@acme-ops.example.com',
    displayName: 'Alice Chen',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'bob@acme-ops.example.com',
    displayName: 'Bob Patel',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'carol@acme-ops.example.com',
    displayName: 'Carol Diaz',
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'dave@beta-studio.example.com',
    displayName: 'Dave Kim',
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'erin@beta-studio.example.com',
    displayName: 'Erin Novak',
  },
];

const SEED_WORKSPACES: readonly SeedWorkspaceSpec[] = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    slug: 'acme-ops',
    name: 'Acme Ops',
    createdByUserId: '10000000-0000-4000-8000-000000000001',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    slug: 'beta-studio',
    name: 'Beta Studio',
    createdByUserId: '10000000-0000-4000-8000-000000000004',
  },
];

const SEED_MEMBERSHIPS: readonly SeedMembershipSpec[] = [
  {
    workspaceId: '20000000-0000-4000-8000-000000000001',
    userId: '10000000-0000-4000-8000-000000000001',
    role: 'owner',
  },
  {
    workspaceId: '20000000-0000-4000-8000-000000000001',
    userId: '10000000-0000-4000-8000-000000000002',
    role: 'admin',
  },
  {
    workspaceId: '20000000-0000-4000-8000-000000000001',
    userId: '10000000-0000-4000-8000-000000000003',
    role: 'member',
  },
  {
    workspaceId: '20000000-0000-4000-8000-000000000002',
    userId: '10000000-0000-4000-8000-000000000004',
    role: 'owner',
  },
  {
    workspaceId: '20000000-0000-4000-8000-000000000002',
    userId: '10000000-0000-4000-8000-000000000005',
    role: 'member',
  },
];

const SEED_WORK_ITEMS: readonly SeedWorkItemSpec[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    workspaceId: '20000000-0000-4000-8000-000000000001',
    kind: 'request',
    status: 'open',
    priority: 'high',
    title: 'Provision production RDS read replica',
    description: 'Requesting approval to add a read replica for analytics reporting.',
    requesterId: '10000000-0000-4000-8000-000000000003',
    assigneeId: '10000000-0000-4000-8000-000000000002',
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    workspaceId: '20000000-0000-4000-8000-000000000001',
    kind: 'task',
    status: 'in_progress',
    priority: 'medium',
    title: 'Rotate staging API signing keys',
    description: 'Schedule quarterly key rotation and verify health checks.',
    requesterId: '10000000-0000-4000-8000-000000000002',
    assigneeId: '10000000-0000-4000-8000-000000000003',
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    workspaceId: '20000000-0000-4000-8000-000000000001',
    kind: 'request',
    status: 'in_review',
    priority: 'urgent',
    title: 'Approve Q4 cloud budget increase',
    description: 'Needs owner sign-off for additional ECS Fargate capacity.',
    requesterId: '10000000-0000-4000-8000-000000000002',
    assigneeId: '10000000-0000-4000-8000-000000000001',
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    workspaceId: '20000000-0000-4000-8000-000000000002',
    kind: 'request',
    status: 'open',
    priority: 'medium',
    title: 'Request design system Figma seats',
    description: 'Two new contractors need editor access for the Q1 refresh.',
    requesterId: '10000000-0000-4000-8000-000000000005',
    assigneeId: '10000000-0000-4000-8000-000000000004',
  },
  {
    id: '30000000-0000-4000-8000-000000000005',
    workspaceId: '20000000-0000-4000-8000-000000000002',
    kind: 'task',
    status: 'completed',
    priority: 'low',
    title: 'Publish onboarding checklist',
    description: 'Share updated workspace onboarding guide with studio members.',
    requesterId: '10000000-0000-4000-8000-000000000004',
    assigneeId: null,
  },
];

const SEED_APPROVALS: readonly SeedApprovalSpec[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    workspaceId: '20000000-0000-4000-8000-000000000001',
    workItemId: '30000000-0000-4000-8000-000000000003',
    status: 'pending',
    requestedByUserId: '10000000-0000-4000-8000-000000000002',
    approverId: '10000000-0000-4000-8000-000000000001',
  },
];

export async function seedDatabase(db: Kysely<Database>): Promise<SeedSummary> {
  const passwordHash = await hashPassword(DEFAULT_SEED_PASSWORD);

  return db.transaction().execute(async (trx) => {
    const userIdBySeedId = new Map<string, string>();

    for (const u of SEED_USERS) {
      const existing = await trx
        .selectFrom('users')
        .select('id')
        .where(sql<boolean>`lower(email) = ${u.email.toLowerCase()}`)
        .executeTakeFirst();

      if (existing !== undefined) {
        userIdBySeedId.set(u.id, existing.id);
      } else {
        await trx
          .insertInto('users')
          .values({
            id: u.id,
            email: u.email.toLowerCase(),
            password_hash: passwordHash,
            display_name: u.displayName,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();
        userIdBySeedId.set(u.id, u.id);
      }
    }

    const workspaceIdBySeedId = new Map<string, string>();

    for (const ws of SEED_WORKSPACES) {
      const existingWs = await trx
        .selectFrom('workspaces')
        .select('id')
        .where('slug', '=', ws.slug)
        .executeTakeFirst();

      if (existingWs !== undefined) {
        workspaceIdBySeedId.set(ws.id, existingWs.id);
      } else {
        const createdByUserId = userIdBySeedId.get(ws.createdByUserId) ?? ws.createdByUserId;
        await trx
          .insertInto('workspaces')
          .values({
            id: ws.id,
            slug: ws.slug,
            name: ws.name,
            created_by_user_id: createdByUserId,
          })
          .onConflict((oc) => oc.column('slug').doNothing())
          .execute();
        workspaceIdBySeedId.set(ws.id, ws.id);
      }
    }

    for (const m of SEED_MEMBERSHIPS) {
      const workspaceId = workspaceIdBySeedId.get(m.workspaceId) ?? m.workspaceId;
      const userId = userIdBySeedId.get(m.userId) ?? m.userId;

      await trx
        .insertInto('memberships')
        .values({
          workspace_id: workspaceId,
          user_id: userId,
          role: m.role,
        })
        .onConflict((oc) => oc.columns(['workspace_id', 'user_id']).doUpdateSet({ role: m.role }))
        .execute();
    }

    for (const item of SEED_WORK_ITEMS) {
      const workspaceId = workspaceIdBySeedId.get(item.workspaceId) ?? item.workspaceId;
      const requesterId = userIdBySeedId.get(item.requesterId) ?? item.requesterId;
      const assigneeId =
        item.assigneeId !== null ? (userIdBySeedId.get(item.assigneeId) ?? item.assigneeId) : null;

      await trx
        .insertInto('work_items')
        .values({
          id: item.id,
          workspace_id: workspaceId,
          kind: item.kind,
          status: item.status,
          priority: item.priority,
          title: item.title,
          description: item.description,
          requester_id: requesterId,
          assignee_id: assigneeId,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .execute();
    }

    for (const approval of SEED_APPROVALS) {
      const workspaceId = workspaceIdBySeedId.get(approval.workspaceId) ?? approval.workspaceId;
      const requestedByUserId =
        userIdBySeedId.get(approval.requestedByUserId) ?? approval.requestedByUserId;
      const approverId =
        approval.approverId !== null
          ? (userIdBySeedId.get(approval.approverId) ?? approval.approverId)
          : null;

      await trx
        .insertInto('approvals')
        .values({
          id: approval.id,
          workspace_id: workspaceId,
          work_item_id: approval.workItemId,
          status: approval.status,
          requested_by_user_id: requestedByUserId,
          approver_id: approverId,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    return {
      workspaces: SEED_WORKSPACES.map((w) => w.slug),
      usersCount: SEED_USERS.length,
      workItemsCount: SEED_WORK_ITEMS.length,
    };
  });
}
