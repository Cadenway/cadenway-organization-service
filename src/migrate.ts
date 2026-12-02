import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { provisionJobs } from '@cadenway/nest-jobs/provisioning';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import { migrationConfigSchema } from './config/app-config.js';
import type { MigrationConfig } from './config/app-config.js';
import { jobQueues } from './config/job-queues.js';
import {
  ConcurrentIndexLockTimeoutError,
  retryOnLockTimeout,
} from './infrastructure/database/concurrent-index.js';
import type { LockTimeoutRetry } from './infrastructure/database/concurrent-index.js';
import { finishInvitationBatchReservationIndex } from './infrastructure/database/invitation-batch-reservation-index.js';
import { finishInvitationOrganizationIndex } from './infrastructure/database/invitation-organization-index.js';
import { finishMemberUserOrganizationIndex } from './infrastructure/database/member-user-organization-index.js';
import { finishOutboxLeaseIndex } from './infrastructure/database/outbox-lease-index.js';
import { clearRemovedMemberActivity } from './infrastructure/database/removed-member-activity.js';
import { finishTombstoneDeletionSequences } from './infrastructure/database/tombstone-deletion-sequences.js';

// Entry point of the one-off migration container (`node dist/migrate.js`), which the GitOps agent of
// cadenway-ops runs before it starts a new version. drizzle-kit is a development dependency and is
// not in the production image, so the migrations are applied with the runtime migrator.
//
// They run as the migrator role of MIGRATION_DATABASE_URL, which owns the tables: the application
// role of DATABASE_URL holds no DDL right and would be refused. The variable is validated only when
// there is something to apply, and a missing or malformed one stops the container with a
// ConfigError that names it.
//
// Once the Drizzle transaction commits, the tombstone sequence backfill runs in bounded system
// transactions under the migration advisory lock. Committed batches survive a failed run.
// Then, on every run, the last activity of removed memberships is cleared the same way (0023): a
// release before it removes memberships without clearing it, so a re-upgrade repairs those rows.
// The indexes a migration leaves to be built concurrently
// are finished on the same session, outside any transaction: the outbox lease expiry index
// (0010, with its two status checks validated), the reservation index of the invitation batch
// replays (0013), the account and organization index of the active members (0015), which then
// drops the index it replaces, and the organization index of the answered invitations (0021). A lock
// wait of the migration transaction or of any of these four
// finalizations that reaches the role's lock_timeout, or a deadlock that aborts one of them, is
// retried with backoff, each retry logged; the migration transaction rolls back whole first. When one times out on every
// attempt, the migrator logs why on the standard error and exits with LOCK_TIMEOUT_EXIT_CODE (75,
// EX_TEMPFAIL of sysexits.h): a transient failure, retryable by running the migrator again for the
// same revision (docs/development.md). Every other failure exits with 1.
//
// The migrator also provisions pg-boss and grants its runtime privileges to organization_app.
/**
 * Constant migrationsFolder
 *
 * @description
 * Location of the migration files included in the service image.
 *
 * @type {string}
 */
const migrationsFolder: string = fileURLToPath(new URL('../migrations', import.meta.url));

/**
 * Exit code of a run whose concurrent index finalization timed out on its lock waits on every
 * attempt: `EX_TEMPFAIL` of sysexits.h, a transient failure to retry. Documented in
 * `docs/development.md`; no other path of the service exits with it.
 */
const LOCK_TIMEOUT_EXIT_CODE = 75;

/** Logs a lock timeout retry of an index finalization. */
function logRetry(retry: LockTimeoutRetry): void {
  console.log(
    `A lock wait timed out while finishing ${retry.index}; attempt ${String(retry.nextAttempt)} of ${String(retry.attempts)} in ${String(retry.delayMs)} ms.`,
  );
}

/** Applies the migrations, finishes the concurrent indexes and provisions the job queues. */
async function applyMigrations(): Promise<void> {
  const migration: Readonly<MigrationConfig> = loadConfig(migrationConfigSchema);
  const pool: pg.Pool = new pg.Pool({
    connectionString: migration.MIGRATION_DATABASE_URL,
    application_name: 'organization-service-migrator',
  });
  try {
    const client = await pool.connect();
    try {
      await client.query(
        "select pg_advisory_lock(hashtextextended('organization-service:migrations', 0))",
      );
      // One transaction for every pending migration: a lock wait past the role's lock_timeout or a
      // deadlock rolls it back whole, so it runs again, as the finalizations below do.
      await retryOnLockTimeout(
        'the migration transaction',
        () => migrate(drizzle({ client }), { migrationsFolder }),
        logRetry,
      );
      await finishTombstoneDeletionSequences(new SystemTransactionRunner(pool), logRetry);
      const cleared: number = await clearRemovedMemberActivity(
        new SystemTransactionRunner(pool),
        logRetry,
      );
      if (cleared > 0) {
        console.log(`Cleared the last activity of ${String(cleared)} removed memberships.`);
      }
      await finishOutboxLeaseIndex(client, logRetry);
      await finishInvitationBatchReservationIndex(client, logRetry);
      await finishMemberUserOrganizationIndex(client, logRetry);
      await finishInvitationOrganizationIndex(client, logRetry);
      console.log('Migrations applied.');
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
  await provisionJobs({
    connection: { connectionString: migration.MIGRATION_DATABASE_URL },
    appRole: 'organization_app',
    queues: jobQueues,
  });
  console.log('Job queues provisioned.');
}

if (!existsSync(`${migrationsFolder}/meta/_journal.json`)) {
  console.log('No migration has been generated yet: nothing to apply.');
} else {
  try {
    await applyMigrations();
  } catch (error) {
    if (!(error instanceof ConcurrentIndexLockTimeoutError)) throw error;
    console.error(error.message);
    process.exitCode = LOCK_TIMEOUT_EXIT_CODE;
  }
}
