import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDbClient } from '../../apps/api/src/db/client.js';
import { runMigrations } from '../../apps/api/src/db/migrate.js';
import { seedDatabase } from '../../apps/api/src/db/seed.js';

async function main() {
  const databaseUrl =
    process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
  const migrationsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../migrations');
  const dbClient = createDbClient(databaseUrl);

  try {
    await runMigrations({ pool: dbClient.pool, migrationsDir });
    const summary = await seedDatabase(dbClient.db);
    console.log(
      `Seeded workspaces (${summary.workspaces.join(', ')}), ${summary.usersCount} users, and ${summary.workItemsCount} work items.`,
    );
  } finally {
    await dbClient.close();
  }
}

void main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
