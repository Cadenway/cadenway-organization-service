import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import { retryOnLockTimeout } from './concurrent-index.js';
import type { LockTimeoutRetryReporter } from './concurrent-index.js';

/** Maximum number of removed memberships cleared in one committed transaction. */
const BATCH_SIZE: number = 500;

/**
 * Clears the last activity (`last_active_at`, `activity_version`, `0023`) of removed memberships.
 * This release clears both columns in the statement that removes a membership, and only an active
 * membership ever records a window; a release before it removes memberships without clearing
 * them, so a rollback below this release leaves removed rows that still hold a window. The
 * migrator runs this on every start, after the migrations and under their advisory lock, so a
 * re-upgrade repairs those rows: idempotent, and a run that finds none does one scan of `members`
 * and writes nothing. Each batch runs in its own system transaction (the policy of `members` is
 * forced) with keyset paging on the primary key, locks its rows, and commits independently; a
 * failure leaves the committed batches intact and the next run resumes.
 *
 * @param {SystemTransactionRunner} runner - The migrator's system transaction runner.
 * @param {LockTimeoutRetryReporter} report - Receives transient lock retries.
 * @returns {Promise<number>} The memberships cleared.
 */
export async function clearRemovedMemberActivity(
  runner: SystemTransactionRunner,
  report?: LockTimeoutRetryReporter,
): Promise<number> {
  let cleared: number = 0;
  let after: string | null = null;
  for (;;) {
    let ids: readonly string[] = [];
    await retryOnLockTimeout(
      'the activity cleanup of the removed memberships',
      async (): Promise<void> => {
        ids = await runner.run(async (transaction: TransactionScope): Promise<string[]> => {
          const result = await transaction.db.execute<{ id: string }>(sql`
            with batch as materialized (
              select id
              from members
              where removed_at is not null
                and (last_active_at is not null or activity_version is not null)
                and (${after}::uuid is null or id > ${after}::uuid)
              order by id
              limit ${BATCH_SIZE}
              for update
            )
            update members
            set last_active_at = null, activity_version = null
            from batch
            where members.id = batch.id
            returning members.id`);
          return result.rows.map((row): string => row.id);
        });
      },
      report,
    );
    if (ids.length === 0) return cleared;
    cleared += ids.length;
    after = ids.reduce((last: string, id: string): string => (id > last ? id : last));
  }
}
