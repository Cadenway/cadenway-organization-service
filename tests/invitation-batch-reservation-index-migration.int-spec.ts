import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { expect, it, vi } from 'vitest';

const composeFile = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));
const project = `cadenway-organization-reservation-index-test-${String(process.pid)}`;

// PostgreSQL is the only container in this suite. It needs no service-discovery network.
const loopbackPostgres = `
services:
  postgres:
    network_mode: bridge
networks:
  default:
    external: true
    name: bridge
`;

function compose(...args: readonly string[]): string {
  return execFileSync(
    'docker',
    ['compose', '--project-name', project, '--file', composeFile, '--file', '-', ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, DEV_POSTGRES_PORT: '0' },
      input: loopbackPostgres,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
}

/** Runs `src/migrate.ts` as the migration container does, its logs silenced. */
async function runMigrator(): Promise<void> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    vi.resetModules();
    await import('../src/migrate.js');
  } finally {
    log.mockRestore();
  }
}

it('builds the reservation index concurrently after an upgrade and rebuilds it when unusable', async () => {
  let owner: pg.Client | undefined;
  let blocker: pg.Client | undefined;
  try {
    compose('up', '--detach', '--wait', '--wait-timeout', '60', 'postgres');
    const port = compose('port', 'postgres', '5432').trim().split(':').at(-1);
    if (!port) throw new Error('PostgreSQL has no test port.');
    const connectionString = `postgres://organization_migrator:organization_migrator@127.0.0.1:${port}/organization`;
    owner = new pg.Client(connectionString);
    await owner.connect();
    const catalog: pg.Client = owner;

    /**
     * The state of the reservation index in the catalog.
     *
     * @returns Its definition and whether it is usable, or `null` when it is missing.
     */
    const reservationIndex = async (): Promise<{ definition: string; usable: boolean } | null> => {
      const result = await catalog.query<{ definition: string; usable: boolean }>(
        `select pg_get_indexdef(indexrelid) as definition, indisvalid and indisready as usable
         from pg_index
         where indexrelid = to_regclass('public.invitation_batch_replays_reservation_index')`,
      );
      return result.rows[0] ?? null;
    };

    const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
    // Stop after 0012_invitation_batch_replays: the release before the reservation index.
    const migrations = readMigrationFiles({ migrationsFolder });
    const baseline = migrations.slice(0, 13);
    await owner.query('begin');
    await owner.query('create schema drizzle');
    await owner.query(`create table drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint)`);
    for (const migration of baseline) {
      for (const statement of migration.sql) {
        await owner.query(statement);
      }
      await owner.query(
        'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
        [migration.hash, migration.folderMillis],
      );
    }
    await owner.query('commit');
    expect(await reservationIndex()).toBeNull();

    vi.stubEnv('MIGRATION_DATABASE_URL', connectionString);
    await runMigrator();

    const expected = {
      definition:
        "CREATE INDEX invitation_batch_replays_reservation_index ON public.invitation_batch_replays USING btree (organization_id, expires_at) WHERE (state = 'reserved'::text)",
      usable: true,
    };
    expect(await reservationIndex()).toEqual(expected);
    expect(
      (await owner.query('select count(*)::int as applied from drizzle.__drizzle_migrations')).rows,
    ).toEqual([{ applied: migrations.length }]);

    // Run again: a valid index is kept.
    await runMigrator();
    expect(await reservationIndex()).toEqual(expected);

    // A concurrent build cut short leaves an invalid index of the expected definition: a writer
    // that holds its table lock keeps the build waiting until its statement timeout.
    await owner.query('drop index concurrently public.invitation_batch_replays_reservation_index');
    blocker = new pg.Client(connectionString);
    await blocker.connect();
    await blocker.query('begin');
    await blocker.query('lock table invitation_batch_replays in row exclusive mode');
    await owner.query("set statement_timeout = '500ms'");
    await expect(
      owner.query(`create index concurrently invitation_batch_replays_reservation_index
        on public.invitation_batch_replays using btree (organization_id, expires_at)
        where state = 'reserved'`),
    ).rejects.toMatchObject({ code: '57014' });
    await owner.query('reset statement_timeout');
    await blocker.query('rollback');
    expect(await reservationIndex()).toEqual({ ...expected, usable: false });

    await runMigrator();
    expect(await reservationIndex()).toEqual(expected);

    // Another definition under the name stops the migration rather than being replaced.
    await owner.query('drop index concurrently public.invitation_batch_replays_reservation_index');
    await owner.query(`create index concurrently invitation_batch_replays_reservation_index
      on public.invitation_batch_replays using btree (organization_id)`);
    await expect(runMigrator()).rejects.toThrow(/differs from the expected definition/u);
  } finally {
    vi.unstubAllEnvs();
    try {
      await blocker?.end();
      await owner?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  }
});
