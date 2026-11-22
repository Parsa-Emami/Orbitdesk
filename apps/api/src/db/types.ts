export interface SchemaMigrationsTable {
  filename: string;
  applied_at: Date;
}

export interface Database {
  schema_migrations: SchemaMigrationsTable;
}
