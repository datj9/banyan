/**
 * Spawn a disposable Postgres 16 container for an integration test file,
 * apply the project's Drizzle migrations, and hand back the connection URL.
 *
 * Each integration test file calls `startPostgresContainer()` once in
 * `beforeAll` and `stopPostgresContainer()` in `afterAll`. Containers are
 * disposable and isolated — no cross-file state.
 */

import { resolve } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

const MIGRATIONS_FOLDER = resolve(__dirname, '../src/db/migrations');

export interface ContainerHandle {
  url: string;
  container: StartedPostgreSqlContainer;
}

export async function startPostgresContainer(): Promise<ContainerHandle> {
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('hr_portal_test')
    .withUsername('test')
    .withPassword('test')
    .start();

  const url = container.getConnectionUri();

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await pool.end();

  return { url, container };
}

export async function stopPostgresContainer(handle: ContainerHandle): Promise<void> {
  await handle.container.stop();
}
