import { finishOutboxLeaseMigration } from '@cadenway/nest-messaging/outbox/schema';
import type pg from 'pg';

import { retryOnLockTimeout } from './concurrent-index.js';
import type { LockTimeoutRetryReporter } from './concurrent-index.js';

/**
 * Finishes the outbox lease expansion of `0010` with `finishOutboxLeaseMigration` of
 * `@cadenway/nest-messaging`: `outbox_events_lease_expiry_index` built concurrently, then the two
 * status checks validated. Both wait for a lock on `outbox_events` under the migrator's
 * `lock_timeout`, so a timeout (`55P03`) runs the whole kit step again with the backoff of
 * `retryOnLockTimeout`; the kit step reads the catalog again on each run. Its own checks apply: it
 * builds without `if not exists`, so an index that appeared meanwhile fails the build instead of
 * being taken for the expected one.
 *
 * @throws {ConcurrentIndexLockTimeoutError} When the lock waits time out on all five attempts.
 * @throws What the kit step throws otherwise.
 */
export function finishOutboxLeaseIndex(
  client: pg.PoolClient,
  report?: LockTimeoutRetryReporter,
): Promise<void> {
  return retryOnLockTimeout(
    'outbox_events_lease_expiry_index',
    () => finishOutboxLeaseMigration(client),
    report,
  );
}
