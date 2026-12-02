import type pg from 'pg';

import { finishConcurrentIndex } from './concurrent-index.js';
import type { ConcurrentIndex, LockTimeoutRetryReporter } from './concurrent-index.js';

/** `invitations_organization_answered_index`, declared by the schema and the snapshot of `0021`. */
const INVITATION_ORGANIZATION_INDEX: ConcurrentIndex = {
  table: 'invitations',
  name: 'invitations_organization_answered_index',
  columns: ['organization_id', 'id'],
  where: "status <> 'pending'",
  catalogPredicate: "(status <> 'pending'::text)",
  tableMigration: 'invitations',
  description: 'organization index of the answered and revoked invitations',
};

/**
 * Builds `invitations_organization_answered_index` (`organization_id`, `id`) where
 * `status <> 'pending'` concurrently once the Drizzle transaction commits (`finishConcurrentIndex`,
 * which retries a lock timeout). With `invitations_organization_pending_index`, it scopes the
 * erasure of a deleted organization's invitations to that organization, so it never scans the
 * invitations of the others. Idempotent; the release before ignores it after a rollback.
 *
 * @throws When another migrator holds the lock, the table is missing, the index differs, or the
 * build fails otherwise or keeps timing out on its lock waits.
 */
export function finishInvitationOrganizationIndex(
  client: pg.PoolClient,
  report?: LockTimeoutRetryReporter,
): Promise<void> {
  return finishConcurrentIndex(client, INVITATION_ORGANIZATION_INDEX, report);
}
