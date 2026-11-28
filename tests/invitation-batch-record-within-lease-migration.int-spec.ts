import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { expect, it, vi } from 'vitest';

import { INVITATION_BATCH_COMMIT_MARGIN_MS } from '../src/modules/organizations/domain/policies/invitations/invitation-batch-replay.policy.js';

const composeFile = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));
const project = `cadenway-organization-lease-trigger-test-${String(process.pid)}`;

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

it('adds the deferred lease trigger after an upgrade, which refuses only a record committed past its lease', async () => {
  let owner: pg.Client | undefined;
  try {
    compose('up', '--detach', '--wait', '--wait-timeout', '60', 'postgres');
    const port = compose('port', 'postgres', '5432').trim().split(':').at(-1);
    if (!port) throw new Error('PostgreSQL has no test port.');
    const connectionString = `postgres://organization_migrator:organization_migrator@127.0.0.1:${port}/organization`;
    owner = new pg.Client(connectionString);
    await owner.connect();
    const client: pg.Client = owner;

    const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
    // Stop after 0013_invitation_batch_reservation_index: the release before the trigger.
    const migrations = readMigrationFiles({ migrationsFolder });
    const baseline = migrations.slice(0, 14);
    await client.query('begin');
    await client.query('create schema drizzle');
    await client.query(`create table drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint)`);
    for (const migration of baseline) {
      for (const statement of migration.sql) {
        await client.query(statement);
      }
      await client.query(
        'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
        [migration.hash, migration.folderMillis],
      );
    }
    await client.query('commit');

    vi.stubEnv('MIGRATION_DATABASE_URL', connectionString);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      vi.resetModules();
      await import('../src/migrate.js');
    } finally {
      log.mockRestore();
    }

    // The trigger is deferred to COMMIT, and its margin is the one of the service.
    const trigger = await client.query<{
      deferrable: boolean;
      deferred: boolean;
      margin: string;
    }>(
      `select tgdeferrable as deferrable, tginitdeferred as deferred,
         convert_from(substring(tgargs from 1 for length(tgargs) - 1), 'UTF8') as margin
       from pg_trigger where tgname = 'invitation_batch_replays_record_within_lease'`,
    );
    expect(trigger.rows).toEqual([
      {
        deferrable: true,
        deferred: true,
        margin: String(INVITATION_BATCH_COMMIT_MARGIN_MS / 1000),
      },
    ]);
    expect(
      (await client.query('select count(*)::int as applied from drizzle.__drizzle_migrations'))
        .rows,
    ).toEqual([{ applied: migrations.length }]);

    // One organization, and the reservations of three keys.
    const organizationId: string = randomUUID();
    const userId: string = randomUUID();
    await client.query("set app.system_access = 'on'");
    await client.query(
      `insert into directory_users (user_id, name, email, email_verified, email_version)
       values ($1, 'Inès Robert', 'ines.robert@ateliernord.fr', true, 1)`,
      [userId],
    );
    await client.query(
      `insert into organizations
         (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '6-20', 'other', $2)`,
      [organizationId, userId],
    );
    const reserve = async (key: string, seconds: number): Promise<void> => {
      await client.query(
        `insert into invitation_batch_replays
           (organization_id, actor_user_id, key_digest, request_digest, state, lease_id, expires_at)
         values ($1, $2, md5($3) || md5($3), md5($3) || md5($3), 'reserved', gen_random_uuid(),
                 clock_timestamp() + make_interval(secs => $4))`,
        [organizationId, userId, key, seconds],
      );
    };
    const record = `update invitation_batch_replays
      set state = 'committed', lease_id = null, outcome = '[]'::jsonb,
          expires_at = clock_timestamp() + interval '24 hours'
      where key_digest = md5($1) || md5($1)`;
    await reserve('on-time', 30);
    await reserve('late', 5.5);
    await reserve('earlier-release', 5.5);
    await reserve('taken-over', 1);

    // On time: the COMMIT stores the record.
    await client.query('begin');
    await client.query(record, ['on-time']);
    await client.query('commit');

    // Late, from a writer that opted in: the record was written within the margin, but the
    // COMMIT came after it.
    await client.query('begin');
    await client.query(`select set_config('cadenway.invitation_batch_lease_enforced', 'on', true)`);
    await client.query(record, ['late']);
    await new Promise<void>((resolve) => setTimeout(resolve, 700));
    await expect(client.query('commit')).rejects.toMatchObject({
      code: 'P0001',
      constraint: 'invitation_batch_replays_record_within_lease',
    });

    // Late, from a writer that does not opt in, as a replica of an earlier release: it commits
    // as it always did.
    await client.query('begin');
    await client.query(record, ['earlier-release']);
    await new Promise<void>((resolve) => setTimeout(resolve, 700));
    await client.query('commit');

    // A takeover of a lease that ran out stays a reservation: the trigger never fires on it.
    await new Promise<void>((resolve) => setTimeout(resolve, 1_100));
    await client.query('begin');
    await client.query(
      `update invitation_batch_replays
       set lease_id = gen_random_uuid(), expires_at = clock_timestamp() + interval '30 seconds'
       where key_digest = md5($1) || md5($1)`,
      ['taken-over'],
    );
    await client.query('commit');

    const states = await client.query<{ key: string; state: string }>(
      `select case key_digest when md5('on-time') || md5('on-time') then 'on-time'
                              when md5('late') || md5('late') then 'late'
                              when md5('earlier-release') || md5('earlier-release') then 'earlier-release'
                              else 'taken-over' end as key, state
       from invitation_batch_replays order by 1`,
    );
    expect(states.rows).toEqual([
      { key: 'earlier-release', state: 'committed' },
      { key: 'late', state: 'reserved' },
      { key: 'on-time', state: 'committed' },
      { key: 'taken-over', state: 'reserved' },
    ]);
  } finally {
    vi.unstubAllEnvs();
    try {
      await owner?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  }
});
