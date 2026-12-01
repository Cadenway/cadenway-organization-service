import type pg from 'pg';

import { finishConcurrentIndex } from './concurrent-index.js';
import type { ConcurrentIndex } from './concurrent-index.js';

/** `invitation_batch_replays_reservation_index`, declared by the schema and the snapshot of `0013`. */
const RESERVATION_INDEX: ConcurrentIndex = {
  table: 'invitation_batch_replays',
  name: 'invitation_batch_replays_reservation_index',
  columns: ['organization_id', 'expires_at'],
  where: "state = 'reserved'",
  catalogPredicate: "(state = 'reserved'::text)",
  tableMigration: 'invitation_batch_replays',
  description: 'reservation index of invitation_batch_replays',
};

/**
 * Builds `invitation_batch_replays_reservation_index` (`organization_id`, `expires_at`) where
 * `state = 'reserved'` concurrently once the Drizzle transaction commits (`finishConcurrentIndex`).
 *
 * @throws When another migrator holds the lock, the table is missing, or the index differs.
 */
export function finishInvitationBatchReservationIndex(client: pg.PoolClient): Promise<void> {
  return finishConcurrentIndex(client, RESERVATION_INDEX);
}
