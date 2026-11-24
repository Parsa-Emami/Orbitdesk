import type {
  AuditEntityType,
  WorkItemKind,
  WorkItemPriority,
  WorkItemStatus,
  WorkspaceRole,
} from '@orbitdesk/contracts';
import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

export interface SchemaMigrationsTable {
  filename: string;
  applied_at: Generated<Date>;
}

export interface UsersTable {
  id: Generated<string>;
  email: string;
  password_hash: string;
  display_name: string;
  last_workspace_id: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type UserRow = Selectable<UsersTable>;
export type NewUser = Insertable<UsersTable>;
export type UserUpdate = Updateable<UsersTable>;

export interface SessionsTable {
  id: Generated<string>;
  token_hash: string;
  user_id: string;
  ip_address: Generated<string | null>;
  user_agent: Generated<string | null>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  revoked_at: Generated<Date | null>;
  created_at: Generated<Date>;
}

export type SessionRow = Selectable<SessionsTable>;
export type NewSession = Insertable<SessionsTable>;
export type SessionUpdate = Updateable<SessionsTable>;

export interface WorkspacesTable {
  id: Generated<string>;
  slug: string;
  name: string;
  created_by_user_id: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type WorkspaceRow = Selectable<WorkspacesTable>;
export type NewWorkspace = Insertable<WorkspacesTable>;
export type WorkspaceUpdate = Updateable<WorkspacesTable>;

export interface MembershipsTable {
  id: Generated<string>;
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type MembershipRow = Selectable<MembershipsTable>;
export type NewMembership = Insertable<MembershipsTable>;
export type MembershipUpdate = Updateable<MembershipsTable>;

export interface InvitationsTable {
  id: Generated<string>;
  workspace_id: string;
  email: string;
  role: WorkspaceRole;
  token_hash: string;
  invited_by_user_id: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  accepted_at: Generated<Date | null>;
  revoked_at: Generated<Date | null>;
  created_at: Generated<Date>;
}

export type InvitationRow = Selectable<InvitationsTable>;
export type NewInvitation = Insertable<InvitationsTable>;
export type InvitationUpdate = Updateable<InvitationsTable>;

export interface AuditEntriesTable {
  id: Generated<string>;
  workspace_id: string;
  actor_user_id: string;
  entity_type: AuditEntityType;
  entity_id: string;
  action: string;
  metadata: Generated<Record<string, unknown>>;
  created_at: Generated<Date>;
}

export type AuditEntryRow = Selectable<AuditEntriesTable>;
export type NewAuditEntry = Insertable<AuditEntriesTable>;
export type AuditEntryUpdate = Updateable<AuditEntriesTable>;

export interface WorkItemsTable {
  id: Generated<string>;
  workspace_id: string;
  kind: WorkItemKind;
  status: Generated<WorkItemStatus>;
  priority: Generated<WorkItemPriority>;
  title: string;
  description: Generated<string>;
  requester_id: string;
  assignee_id: ColumnType<string | null, string | null | undefined, string | null>;
  due_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  version: Generated<number>;
  search_vector: ColumnType<string, never, never>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type WorkItemRow = Selectable<WorkItemsTable>;
export type NewWorkItem = Insertable<WorkItemsTable>;
export type WorkItemUpdate = Updateable<WorkItemsTable>;

export interface Database {
  schema_migrations: SchemaMigrationsTable;
  users: UsersTable;
  sessions: SessionsTable;
  workspaces: WorkspacesTable;
  memberships: MembershipsTable;
  invitations: InvitationsTable;
  audit_entries: AuditEntriesTable;
  work_items: WorkItemsTable;
}
