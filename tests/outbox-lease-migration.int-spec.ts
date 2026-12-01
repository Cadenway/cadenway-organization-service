import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { expect, it, vi } from 'vitest';

import type { LockTimeoutRetry } from '../src/infrastructure/database/concurrent-index.js';
import { finishOutboxLeaseIndex } from '../src/infrastructure/database/outbox-lease-index.js';

const composeFile = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));
const project = `cadenway-organization-outbox-test-${String(process.pid)}`;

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

/** The validated status checks and whether the lease expiry index is usable. */
const finalizationQuery = `
  select (
    select count(*)::int from pg_constraint
     where conrelid = 'public.outbox_events'::regclass and convalidated
       and conname in ('outbox_events_status_check', 'outbox_events_lease_check')
  ) as checks, (
    select indisvalid and indisready from pg_index
     where indexrelid = to_regclass('public.outbox_events_lease_expiry_index')
  ) as usable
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

it('preserves the legacy outbox and resumes expiry index finalization after an upgrade', async () => {
  let owner: pg.Client | undefined;
  let blocker: pg.Client | undefined;
  try {
    compose('up', '--detach', '--wait', '--wait-timeout', '60', 'postgres');
    const port = compose('port', 'postgres', '5432').trim().split(':').at(-1);
    if (!port) throw new Error('PostgreSQL has no test port.');
    const connectionString = `postgres://organization_migrator:organization_migrator@127.0.0.1:${port}/organization`;
    owner = new pg.Client(connectionString);
    await owner.connect();
    const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
    // Stop after 0009_account_deletion_reservation. A later migration must remain outside the legacy fixture.
    const migrations = readMigrationFiles({ migrationsFolder });
    const baseline = migrations.slice(0, 10);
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
    const eventId = randomUUID();
    await owner.query("set local app.system_access = 'on'");
    await owner.query(
      `insert into outbox_events (id, event_name, subject, stream, payload)
       values ($1, 'organization.wiring-probe.v1', 'evt.organization.wiring-probe.v1', 'EVENTS', '{}')`,
      [eventId],
    );
    await owner.query('commit');

    vi.stubEnv('MIGRATION_DATABASE_URL', connectionString);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await import('../src/migrate.js');
      await owner.query('drop index concurrently public.outbox_events_lease_expiry_index');
      vi.resetModules();
      await import('../src/migrate.js');
    } finally {
      log.mockRestore();
    }

    const finalization = await owner.query(finalizationQuery);
    expect(finalization.rows).toEqual([{ checks: 2, usable: true }]);
    expect(
      (await owner.query('select count(*)::int as applied from drizzle.__drizzle_migrations')).rows,
    ).toEqual([{ applied: migrations.length }]);

    await owner.query("set app.system_access = 'on'");
    const legacy = await owner.query(
      'select status, lease_token, lease_expires_at from outbox_events where id = $1',
      [eventId],
    );
    expect(legacy.rows).toEqual([{ status: 'pending', lease_token: null, lease_expires_at: null }]);
    await expect(
      owner.query("update outbox_events set status = 'leased' where id = $1", [eventId]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'outbox_events_lease_check' });
    const sent = await owner.query(
      "update outbox_events set status = 'sent' where id = $1 returning status",
      [eventId],
    );
    expect(sent.rows).toEqual([{ status: 'sent' }]);

    // A lock wait of the kit step that reaches the lock_timeout (500 ms on this session) is retried:
    // a transaction holding outbox_events keeps the rebuild of the dropped index waiting until the
    // first attempt times out, and is released when the step reports its first retry.
    await owner.query('drop index concurrently public.outbox_events_lease_expiry_index');
    blocker = new pg.Client(connectionString);
    await blocker.connect();
    const holder: pg.Client = blocker;
    await holder.query('begin');
    await holder.query('lock table outbox_events in share update exclusive mode');
    const shortLocks = new pg.Pool({
      connectionString: `${connectionString}?options=${encodeURIComponent('-c lock_timeout=500')}`,
      max: 1,
    });
    try {
      const session = await shortLocks.connect();
      const retries: LockTimeoutRetry[] = [];
      let released: Promise<unknown> = Promise.resolve();
      try {
        await finishOutboxLeaseIndex(session, (retry) => {
          retries.push(retry);
          if (retries.length === 1) released = holder.query('rollback');
        });
      } finally {
        session.release(true);
      }
      await released;
      expect(retries.map(({ index, nextAttempt }) => ({ index, nextAttempt }))).toEqual([
        { index: 'outbox_events_lease_expiry_index', nextAttempt: 2 },
      ]);
    } finally {
      await shortLocks.end();
    }
    expect((await owner.query(finalizationQuery)).rows).toEqual([{ checks: 2, usable: true }]);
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
