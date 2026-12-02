import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import { retryOnLockTimeout } from './concurrent-index.js';
import type { LockTimeoutRetryReporter } from './concurrent-index.js';

/** Maximum number of tombstones updated in one committed transaction. */
const BATCH_SIZE: number = 500;

/**
 * Copies the final sequence into historical tombstones while their organization row still exists.
 * The caller holds the migration advisory lock. Each batch uses the system runner and commits
 * independently; a failure leaves committed batches intact and a rerun resumes from null rows.
 * Keyset paging avoids rescanning orphan tombstones between batches. A second pass catches rows
 * added behind the cursor while a previous version is running; another run is still needed for a
 * legacy write that commits after the final empty pass.
 *
 * @param {SystemTransactionRunner} runner - The migrator's system transaction runner.
 * @param {LockTimeoutRetryReporter} report - Receives transient lock retries.
 * @returns {Promise<void>} Resolves after a pass finds no eligible tombstones.
 */
export async function finishTombstoneDeletionSequences(
  runner: SystemTransactionRunner,
  report?: LockTimeoutRetryReporter,
): Promise<void> {
  let updatedInPass: boolean;
  do {
    updatedInPass = false;
    let after: string | null = null;
    for (;;) {
      let ids: readonly string[] = [];
      await retryOnLockTimeout(
        'the tombstone deletion sequence backfill',
        async (): Promise<void> => {
          ids = await runner.run(async (transaction: TransactionScope): Promise<string[]> => {
            const result = await transaction.db.execute<{ organization_id: string }>(sql`
              with batch as materialized (
                select tombstone.organization_id, organization.deletion_sequence
                from deleted_organizations as tombstone
                join organizations as organization on organization.id = tombstone.organization_id
                where tombstone.deletion_sequence is null
                  and (${after}::uuid is null or tombstone.organization_id > ${after}::uuid)
                order by tombstone.organization_id
                limit ${BATCH_SIZE}
                for update of tombstone
              )
              update deleted_organizations as tombstone
              set deletion_sequence = batch.deletion_sequence
              from batch
              where tombstone.organization_id = batch.organization_id
                and tombstone.deletion_sequence is null
              returning tombstone.organization_id`);
            return result.rows.map((row): string => row.organization_id);
          });
        },
        report,
      );
      if (ids.length === 0) break;
      updatedInPass = true;
      after = ids.reduce((last: string, id: string): string => (id > last ? id : last));
    }
  } while (updatedInPass);
}
