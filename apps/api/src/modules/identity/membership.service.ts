import type { WorkspaceMember, WorkspaceRole } from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry } from './audit.repo.js';

export interface MembershipActor {
  userId: string;
  role: WorkspaceRole;
}

export interface UpdateMemberRoleResult {
  member: WorkspaceMember;
  previousRole: WorkspaceRole;
  changed: boolean;
}

export interface RemoveMemberResult {
  membershipId: string;
  previousRole: WorkspaceRole;
  selfLeave: boolean;
}

export interface MembershipServiceDependencies {
  db: Kysely<Database>;
  onMemberRoleDowngraded?: (
    trx: Kysely<Database>,
    input: {
      workspaceId: string;
      userId: string;
      previousRole: WorkspaceRole;
      newRole: WorkspaceRole;
    },
  ) => Promise<void>;
  onMemberRemoved?: (
    trx: Kysely<Database>,
    input: { workspaceId: string; userId: string; previousRole: WorkspaceRole },
  ) => Promise<void>;
}

export interface MembershipService {
  listMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  updateMemberRole(
    workspaceId: string,
    actor: MembershipActor,
    targetUserId: string,
    newRole: WorkspaceRole,
  ): Promise<UpdateMemberRoleResult>;
  removeMember(
    workspaceId: string,
    actor: MembershipActor,
    targetUserId: string,
  ): Promise<RemoveMemberResult>;
}

async function lockWorkspaceRow(trx: Kysely<Database>, workspaceId: string): Promise<void> {
  await trx
    .selectFrom('workspaces')
    .select('id')
    .where('id', '=', workspaceId)
    .forUpdate()
    .executeTakeFirstOrThrow();
}

async function assertNotLastOwner(trx: Kysely<Database>, workspaceId: string): Promise<void> {
  const owners = await trx
    .selectFrom('memberships')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('role', '=', 'owner')
    .forUpdate()
    .execute();

  if (owners.length <= 1) {
    throw new AppError({
      code: 'LAST_OWNER_PROTECTED',
      detail: 'A workspace must retain at least one owner.',
    });
  }
}

export function createMembershipService(deps: MembershipServiceDependencies): MembershipService {
  return {
    async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
      const rows = await deps.db
        .selectFrom('memberships')
        .innerJoin('users', 'users.id', 'memberships.user_id')
        .select([
          'memberships.user_id',
          'users.display_name',
          'users.email',
          'memberships.role',
          'memberships.created_at',
        ])
        .where('memberships.workspace_id', '=', workspaceId)
        .orderBy('memberships.created_at', 'asc')
        .orderBy('memberships.user_id', 'asc')
        .execute();

      return rows.map((row) => ({
        userId: row.user_id,
        displayName: row.display_name,
        email: row.email,
        role: row.role,
        joinedAt: row.created_at.toISOString(),
      }));
    },

    async updateMemberRole(
      workspaceId: string,
      actor: MembershipActor,
      targetUserId: string,
      newRole: WorkspaceRole,
    ): Promise<UpdateMemberRoleResult> {
      if (actor.role === 'member') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Your workspace role does not permit updating member roles.',
        });
      }

      if (actor.role === 'admin' && newRole === 'owner') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Only a workspace Owner can grant or revoke the owner role.',
        });
      }

      return deps.db.transaction().execute(async (trx) => {
        await lockWorkspaceRow(trx, workspaceId);

        const target = await trx
          .selectFrom('memberships')
          .innerJoin('users', 'users.id', 'memberships.user_id')
          .select([
            'memberships.id',
            'memberships.user_id',
            'memberships.role',
            'memberships.created_at',
            'users.display_name',
            'users.email',
          ])
          .where('memberships.workspace_id', '=', workspaceId)
          .where('memberships.user_id', '=', targetUserId)
          .executeTakeFirst();

        if (target === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Workspace membership not found.',
          });
        }

        if (actor.role === 'admin' && target.role === 'owner') {
          throw new AppError({
            code: 'INSUFFICIENT_ROLE',
            detail: 'Only a workspace Owner can grant or revoke the owner role.',
          });
        }

        if (target.role === newRole) {
          return {
            member: {
              userId: target.user_id,
              displayName: target.display_name,
              email: target.email,
              role: target.role,
              joinedAt: target.created_at.toISOString(),
            },
            previousRole: target.role,
            changed: false,
          };
        }

        if (target.role === 'owner' && newRole !== 'owner') {
          await assertNotLastOwner(trx, workspaceId);
        }

        const updated = await trx
          .updateTable('memberships')
          .set({
            role: newRole,
            updated_at: sql<Date>`now()`,
          })
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', targetUserId)
          .returningAll()
          .executeTakeFirstOrThrow();

        if (
          deps.onMemberRoleDowngraded !== undefined &&
          target.role !== 'member' &&
          newRole === 'member'
        ) {
          await deps.onMemberRoleDowngraded(trx, {
            workspaceId,
            userId: targetUserId,
            previousRole: target.role,
            newRole,
          });
        }

        await appendAuditEntry(trx, {
          workspaceId,
          actorUserId: actor.userId,
          entityType: 'membership',
          entityId: updated.id,
          action: 'membership.role_updated',
          metadata: {
            targetUserId,
            previousRole: target.role,
            newRole,
          },
        });

        return {
          member: {
            userId: target.user_id,
            displayName: target.display_name,
            email: target.email,
            role: updated.role,
            joinedAt: target.created_at.toISOString(),
          },
          previousRole: target.role,
          changed: true,
        };
      });
    },

    async removeMember(
      workspaceId: string,
      actor: MembershipActor,
      targetUserId: string,
    ): Promise<RemoveMemberResult> {
      const selfLeave = targetUserId === actor.userId;

      if (!selfLeave && actor.role === 'member') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Your workspace role does not permit removing other members.',
        });
      }

      return deps.db.transaction().execute(async (trx) => {
        await lockWorkspaceRow(trx, workspaceId);

        const target = await trx
          .selectFrom('memberships')
          .select(['id', 'role'])
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', targetUserId)
          .executeTakeFirst();

        if (target === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Workspace membership not found.',
          });
        }

        if (!selfLeave && actor.role === 'admin' && target.role !== 'member') {
          throw new AppError({
            code: 'INSUFFICIENT_ROLE',
            detail: 'Admins can only remove workspace members.',
          });
        }

        if (target.role === 'owner') {
          await assertNotLastOwner(trx, workspaceId);
        }

        await trx
          .deleteFrom('memberships')
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', targetUserId)
          .execute();

        if (deps.onMemberRemoved !== undefined) {
          await deps.onMemberRemoved(trx, {
            workspaceId,
            userId: targetUserId,
            previousRole: target.role,
          });
        }

        await appendAuditEntry(trx, {
          workspaceId,
          actorUserId: actor.userId,
          entityType: 'membership',
          entityId: target.id,
          action: 'membership.removed',
          metadata: {
            targetUserId,
            previousRole: target.role,
            selfLeave,
          },
        });

        return {
          membershipId: target.id,
          previousRole: target.role,
          selfLeave,
        };
      });
    },
  };
}
