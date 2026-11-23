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

export interface Database {
  schema_migrations: SchemaMigrationsTable;
  users: UsersTable;
  sessions: SessionsTable;
}
