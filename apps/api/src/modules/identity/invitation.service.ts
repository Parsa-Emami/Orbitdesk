import { createHash, randomBytes } from 'node:crypto';
import type {
  AuthWorkspaceSummary,
  InvitationStatus,
  WorkspaceInvitation,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database, InvitationRow } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { appendAuditEntry } from './audit.repo.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InvitationActor {
  userId: string;
  role: WorkspaceRole;
}

export interface CreateInvitationInput {
  email: string;
  role: WorkspaceRole;
}

export interface CreateInvitationResult {
  invitation: WorkspaceInvitation;
  rawToken: string;
}

export interface AcceptInvitationActor {
  id: string;
  email: string;
}

export interface InvitationServiceDependencies {
  db: Kysely<Database>;
  now?: () => Date;
  onInvitationCreated?: (
    trx: Kysely<Database>,
    input: { workspaceId: string; invitation: WorkspaceInvitation; rawToken: string },
  ) => Promise<void>;
}

export interface InvitationService {
  listInvitations(workspaceId: string): Promise<WorkspaceInvitation[]>;
  createInvitation(
    workspaceId: string,
    actor: InvitationActor,
    input: CreateInvitationInput,
  ): Promise<CreateInvitationResult>;
  revokeInvitation(
    workspaceId: string,
    actor: InvitationActor,
    invitationId: string,
  ): Promise<void>;
  acceptInvitation(
    rawToken: string,
    actorUser: AcceptInvitationActor,
  ): Promise<AuthWorkspaceSummary>;
}

type InvitationPublicColumns = Omit<InvitationRow, 'token_hash'>;

const INVITATION_PUBLIC_SELECT = [
  'id',
  'workspace_id',
  'email',
  'role',
  'invited_by_user_id',
  'expires_at',
  'accepted_at',
  'revoked_at',
  'created_at',
] as const;

export function generateInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function deriveInvitationStatus(
  row: Pick<InvitationPublicColumns, 'revoked_at' | 'accepted_at' | 'expires_at'>,
  now: Date,
): InvitationStatus {
  if (row.revoked_at !== null) {
    return 'revoked';
  }
  if (row.accepted_at !== null) {
    return 'accepted';
  }
  if (row.expires_at.getTime() <= now.getTime()) {
    return 'expired';
  }
  return 'pending';
}

function mapInvitationRow(row: InvitationPublicColumns, now: Date): WorkspaceInvitation {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    email: row.email,
    role: row.role,
    invitedByUserId: row.invited_by_user_id,
    status: deriveInvitationStatus(row, now),
    expiresAt: row.expires_at.toISOString(),
    acceptedAt: row.accepted_at !== null ? row.accepted_at.toISOString() : null,
    revokedAt: row.revoked_at !== null ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === '23505'
  );
}

export function createInvitationService(deps: InvitationServiceDependencies): InvitationService {
  const now = deps.now ?? (() => new Date());

  return {
    async listInvitations(workspaceId: string): Promise<WorkspaceInvitation[]> {
      const currentNow = now();
      const rows = await deps.db
        .selectFrom('invitations')
        .select(INVITATION_PUBLIC_SELECT)
        .where('workspace_id', '=', workspaceId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();

      return rows.map((row) => mapInvitationRow(row, currentNow));
    },

    async createInvitation(
      workspaceId: string,
      actor: InvitationActor,
      input: CreateInvitationInput,
    ): Promise<CreateInvitationResult> {
      if (actor.role === 'member') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Your workspace role does not permit creating invitations.',
        });
      }

      if (actor.role === 'admin' && input.role === 'owner') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Only a workspace Owner can invite another owner.',
        });
      }

      const normalizedEmail = input.email.trim().toLowerCase();

      return deps.db.transaction().execute(async (trx) => {
        const existingMember = await trx
          .selectFrom('memberships')
          .innerJoin('users', 'users.id', 'memberships.user_id')
          .select('memberships.id')
          .where('memberships.workspace_id', '=', workspaceId)
          .where(sql<boolean>`lower(users.email) = ${normalizedEmail}`)
          .executeTakeFirst();

        if (existingMember !== undefined) {
          throw new AppError({
            code: 'ALREADY_WORKSPACE_MEMBER',
            detail: 'A user with this email is already a member of this workspace.',
          });
        }

        const currentNow = now();
        const rawToken = generateInvitationToken();
        const tokenHash = hashInvitationToken(rawToken);
        const expiresAt = new Date(currentNow.getTime() + INVITATION_TTL_MS);

        const row = await trx
          .insertInto('invitations')
          .values({
            workspace_id: workspaceId,
            email: normalizedEmail,
            role: input.role,
            token_hash: tokenHash,
            invited_by_user_id: actor.userId,
            expires_at: expiresAt,
          })
          .returning(INVITATION_PUBLIC_SELECT)
          .executeTakeFirstOrThrow();

        const invitation = mapInvitationRow(row, currentNow);

        await appendAuditEntry(trx, {
          workspaceId,
          actorUserId: actor.userId,
          entityType: 'invitation',
          entityId: row.id,
          action: 'invitation.created',
          metadata: {
            email: normalizedEmail,
            role: row.role,
            expiresAt: row.expires_at.toISOString(),
          },
        });

        if (deps.onInvitationCreated !== undefined) {
          await deps.onInvitationCreated(trx, { workspaceId, invitation, rawToken });
        }

        return { invitation, rawToken };
      });
    },

    async revokeInvitation(
      workspaceId: string,
      actor: InvitationActor,
      invitationId: string,
    ): Promise<void> {
      if (actor.role === 'member') {
        throw new AppError({
          code: 'INSUFFICIENT_ROLE',
          detail: 'Your workspace role does not permit revoking invitations.',
        });
      }

      await deps.db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('invitations')
          .select(['id', 'email', 'role', 'accepted_at', 'revoked_at'])
          .where('id', '=', invitationId)
          .where('workspace_id', '=', workspaceId)
          .forUpdate()
          .executeTakeFirst();

        if (row === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Invitation not found.',
          });
        }

        if (actor.role === 'admin' && row.role === 'owner') {
          throw new AppError({
            code: 'INSUFFICIENT_ROLE',
            detail: 'Only a workspace Owner can revoke an owner invitation.',
          });
        }

        if (row.accepted_at !== null) {
          throw new AppError({
            code: 'INVITATION_ALREADY_ACCEPTED',
            detail: 'An accepted invitation cannot be revoked.',
          });
        }

        if (row.revoked_at !== null) {
          throw new AppError({
            code: 'INVITATION_REVOKED',
            detail: 'This invitation has already been revoked.',
          });
        }

        await trx
          .updateTable('invitations')
          .set({ revoked_at: sql<Date>`now()` })
          .where('id', '=', invitationId)
          .where('workspace_id', '=', workspaceId)
          .execute();

        await appendAuditEntry(trx, {
          workspaceId,
          actorUserId: actor.userId,
          entityType: 'invitation',
          entityId: row.id,
          action: 'invitation.revoked',
          metadata: {
            email: row.email,
            role: row.role,
          },
        });
      });
    },

    async acceptInvitation(
      rawToken: string,
      actorUser: AcceptInvitationActor,
    ): Promise<AuthWorkspaceSummary> {
      const tokenHash = hashInvitationToken(rawToken);
      const currentNow = now();

      return deps.db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('invitations')
          .select([
            'id',
            'workspace_id',
            'email',
            'role',
            'expires_at',
            'accepted_at',
            'revoked_at',
          ])
          .where('token_hash', '=', tokenHash)
          .forUpdate()
          .executeTakeFirst();

        if (row === undefined) {
          throw new AppError({
            code: 'RESOURCE_NOT_FOUND',
            detail: 'Invitation not found.',
          });
        }

        if (row.revoked_at !== null) {
          throw new AppError({
            code: 'INVITATION_REVOKED',
            detail: 'This invitation has been revoked.',
          });
        }

        if (row.accepted_at !== null) {
          throw new AppError({
            code: 'INVITATION_ALREADY_ACCEPTED',
            detail: 'This invitation has already been accepted.',
          });
        }

        if (row.expires_at.getTime() <= currentNow.getTime()) {
          throw new AppError({
            code: 'INVITATION_EXPIRED',
            detail: 'This invitation has expired.',
          });
        }

        if (actorUser.email.trim().toLowerCase() !== row.email.trim().toLowerCase()) {
          throw new AppError({
            code: 'INVITATION_EMAIL_MISMATCH',
            detail: 'This invitation was issued for a different email address.',
          });
        }

        const existingMembership = await trx
          .selectFrom('memberships')
          .select('id')
          .where('workspace_id', '=', row.workspace_id)
          .where('user_id', '=', actorUser.id)
          .executeTakeFirst();

        if (existingMembership !== undefined) {
          throw new AppError({
            code: 'ALREADY_WORKSPACE_MEMBER',
            detail: 'You are already a member of this workspace.',
          });
        }

        await trx
          .updateTable('invitations')
          .set({ accepted_at: sql<Date>`now()` })
          .where('id', '=', row.id)
          .where('accepted_at', 'is', null)
          .where('revoked_at', 'is', null)
          .execute();

        let membershipId: string;
        try {
          const inserted = await trx
            .insertInto('memberships')
            .values({
              workspace_id: row.workspace_id,
              user_id: actorUser.id,
              role: row.role,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          membershipId = inserted.id;
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            throw new AppError({
              code: 'ALREADY_WORKSPACE_MEMBER',
              detail: 'You are already a member of this workspace.',
            });
          }
          throw err;
        }

        await appendAuditEntry(trx, {
          workspaceId: row.workspace_id,
          actorUserId: actorUser.id,
          entityType: 'invitation',
          entityId: row.id,
          action: 'invitation.accepted',
          metadata: {
            membershipId,
            role: row.role,
          },
        });

        const workspace = await trx
          .selectFrom('workspaces')
          .select(['id', 'slug', 'name'])
          .where('id', '=', row.workspace_id)
          .executeTakeFirstOrThrow();

        return {
          id: workspace.id,
          slug: workspace.slug,
          name: workspace.name,
          role: row.role,
        };
      });
    },
  };
}
