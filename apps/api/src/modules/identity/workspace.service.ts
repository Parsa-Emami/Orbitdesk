import type { AuthWorkspaceSummary, CreateWorkspaceRequest, Workspace } from '@orbitdesk/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry } from './audit.repo.js';

export interface WorkspaceServiceDependencies {
  db: Kysely<Database>;
}

export interface WorkspaceService {
  createWorkspace(input: CreateWorkspaceRequest, actorUserId: string): Promise<Workspace>;
  listUserWorkspaces(userId: string): Promise<AuthWorkspaceSummary[]>;
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

/**
 * Returns live workspace summaries for the given user ordered deterministically.
 */
export async function listUserWorkspaces(
  db: Kysely<Database>,
  userId: string,
): Promise<AuthWorkspaceSummary[]> {
  return db
    .selectFrom('memberships')
    .innerJoin('workspaces', 'workspaces.id', 'memberships.workspace_id')
    .select(['workspaces.id', 'workspaces.slug', 'workspaces.name', 'memberships.role'])
    .where('memberships.user_id', '=', userId)
    .orderBy('workspaces.created_at', 'asc')
    .orderBy('workspaces.id', 'asc')
    .execute();
}

export function createWorkspaceService(deps: WorkspaceServiceDependencies): WorkspaceService {
  return {
    async createWorkspace(input: CreateWorkspaceRequest, actorUserId: string): Promise<Workspace> {
      const name = input.name.trim();
      const slug = input.slug.trim();

      return deps.db.transaction().execute(async (trx) => {
        let workspaceRow;
        try {
          workspaceRow = await trx
            .insertInto('workspaces')
            .values({
              slug,
              name,
              created_by_user_id: actorUserId,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            throw new AppError({
              code: 'DUPLICATE_WORKSPACE_SLUG',
              detail: `Workspace slug '${slug}' is already in use.`,
              cause: err,
            });
          }
          throw err;
        }

        const membershipRow = await trx
          .insertInto('memberships')
          .values({
            workspace_id: workspaceRow.id,
            user_id: actorUserId,
            role: 'owner',
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await appendAuditEntry(trx, {
          workspaceId: workspaceRow.id,
          actorUserId,
          entityType: 'workspace',
          entityId: workspaceRow.id,
          action: 'workspace.created',
          metadata: {
            slug: workspaceRow.slug,
            name: workspaceRow.name,
            initialRole: membershipRow.role,
          },
        });

        return {
          id: workspaceRow.id,
          slug: workspaceRow.slug,
          name: workspaceRow.name,
          createdByUserId: workspaceRow.created_by_user_id,
          role: membershipRow.role,
          createdAt: workspaceRow.created_at.toISOString(),
          updatedAt: workspaceRow.updated_at.toISOString(),
        };
      });
    },

    async listUserWorkspaces(userId: string): Promise<AuthWorkspaceSummary[]> {
      return listUserWorkspaces(deps.db, userId);
    },
  };
}
