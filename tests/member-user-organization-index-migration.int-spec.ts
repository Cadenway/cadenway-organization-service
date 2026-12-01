import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { expect, it, vi } from 'vitest';

import type { LockTimeoutRetry } from '../src/infrastructure/database/concurrent-index.js';
import { finishMemberUserOrganizationIndex } from '../src/infrastructure/database/member-user-organization-index.js';

const composeFile = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));
const project = `cadenway-organization-member-index-test-${String(process.pid)}`;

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

it('builds the account and organization index of active members concurrently, then drops the older index', async () => {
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
     * The state of the index in the catalog.
     *
     * @returns Its definition and whether it is usable, or `null` when it is missing.
     */
    const memberIndex = async (): Promise<{ definition: string; usable: boolean } | null> => {
      const result = await catalog.query<{ definition: string; usable: boolean }>(
        `select pg_get_indexdef(indexrelid) as definition, indisvalid and indisready as usable
         from pg_index
         where indexrelid = to_regclass('public.members_user_organization_active_index')`,
      );
      return result.rows[0] ?? null;
    };

    const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
    // Stop after 0014_invitation_batch_record_within_lease: the release before the index.
    const migrations = readMigrationFiles({ migrationsFolder });
    const baseline = migrations.slice(0, 15);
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
    expect(await memberIndex()).toBeNull();

    /** Whether the single-column index of the release before still exists. */
    const olderIndexExists = async (): Promise<boolean> => {
      const result = await catalog.query<{ present: boolean }>(
        "select to_regclass('public.members_user_active_index') is not null as present",
      );
      return result.rows[0]?.present === true;
    };
    /** Restores the single-column index of the release before, as a rollback would find it. */
    const restoreOlderIndex = (): Promise<unknown> =>
      catalog.query(`create index concurrently members_user_active_index
        on public.members using btree (user_id) where removed_at is null`);
    expect(await olderIndexExists()).toBe(true);

    vi.stubEnv('MIGRATION_DATABASE_URL', connectionString);
    await runMigrator();

    const expected = {
      definition:
        'CREATE INDEX members_user_organization_active_index ON public.members USING btree (user_id, organization_id, id) WHERE (removed_at IS NULL)',
      usable: true,
    };
    expect(await memberIndex()).toEqual(expected);
    expect(await olderIndexExists()).toBe(false);
    expect(
      (await owner.query('select count(*)::int as applied from drizzle.__drizzle_migrations')).rows,
    ).toEqual([{ applied: migrations.length }]);

    // Run again: a valid index is kept.
    await runMigrator();
    expect(await memberIndex()).toEqual(expected);

    // A concurrent build cut short leaves an invalid index of the expected definition: a writer
    // that holds its table lock keeps the build waiting until its statement timeout. The older
    // index, present again, stays until the new one is rebuilt.
    await restoreOlderIndex();
    await owner.query('drop index concurrently public.members_user_organization_active_index');
    blocker = new pg.Client(connectionString);
    await blocker.connect();
    await blocker.query('begin');
    await blocker.query('lock table members in row exclusive mode');
    await owner.query("set statement_timeout = '500ms'");
    await expect(
      owner.query(`create index concurrently members_user_organization_active_index
        on public.members using btree (user_id, organization_id, id)
        where removed_at is null`),
    ).rejects.toMatchObject({ code: '57014' });
    await owner.query('reset statement_timeout');
    await blocker.query('rollback');
    expect(await memberIndex()).toEqual({ ...expected, usable: false });
    expect(await olderIndexExists()).toBe(true);

    await runMigrator();
    expect(await memberIndex()).toEqual(expected);
    expect(await olderIndexExists()).toBe(false);

    // A lock wait that reaches the lock_timeout (shortened to 500 ms on these sessions) is retried:
    // a transaction holding the table keeps the drop of the older index waiting until the first
    // attempt times out, and is released when the finalization reports its first retry.
    const shortLockTimeout = `${connectionString}?options=${encodeURIComponent('-c lock_timeout=500')}`;
    const holder: pg.Client = blocker;
    await restoreOlderIndex();
    await holder.query('begin');
    await holder.query('lock table members in share update exclusive mode');
    const shortLocks = new pg.Pool({ connectionString: shortLockTimeout, max: 1 });
    try {
      const session = await shortLocks.connect();
      const retries: LockTimeoutRetry[] = [];
      let released: Promise<unknown> = Promise.resolve();
      try {
        await finishMemberUserOrganizationIndex(session, (retry) => {
          retries.push(retry);
          if (retries.length === 1) released = holder.query('rollback');
        });
      } finally {
        session.release(true);
      }
      await released;
      expect(retries.map(({ index, nextAttempt }) => ({ index, nextAttempt }))).toEqual([
        { index: 'members_user_organization_active_index', nextAttempt: 2 },
      ]);
    } finally {
      await shortLocks.end();
    }
    expect(await memberIndex()).toEqual(expected);
    expect(await olderIndexExists()).toBe(false);

    // Lock waits that time out on all five attempts keep the older index, and the migrator exits
    // with the retryable 75 instead of failing.
    await restoreOlderIndex();
    await holder.query('begin');
    await holder.query('lock table members in share update exclusive mode');
    vi.stubEnv('MIGRATION_DATABASE_URL', shortLockTimeout);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await runMigrator();
      expect(process.exitCode).toBe(75);
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      process.exitCode = undefined;
      errors.mockRestore();
      await holder.query('rollback');
    }
    expect(await olderIndexExists()).toBe(true);
    expect(await memberIndex()).toEqual(expected);
    vi.stubEnv('MIGRATION_DATABASE_URL', connectionString);
    await runMigrator();
    expect(process.exitCode).toBeUndefined();
    expect(await olderIndexExists()).toBe(false);

    // Another definition under the name stops the migration rather than being replaced, and the
    // older index is not dropped.
    await restoreOlderIndex();
    await owner.query('drop index concurrently public.members_user_organization_active_index');
    await owner.query(`create index concurrently members_user_organization_active_index
      on public.members using btree (user_id, organization_id) where removed_at is null`);
    await expect(runMigrator()).rejects.toThrow(/differs from the expected definition/u);
    expect(await olderIndexExists()).toBe(true);
  } finally {
    vi.unstubAllEnvs();
    try {
      await blocker?.end();
      await owner?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  }
  // Five lock timeouts and their 15 s of pauses come on top of the container's start.
}, 120_000);
