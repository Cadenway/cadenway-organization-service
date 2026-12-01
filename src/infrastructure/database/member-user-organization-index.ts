import type pg from 'pg';

import { finishConcurrentIndex } from './concurrent-index.js';
import type { ConcurrentIndex, LockTimeoutRetryReporter } from './concurrent-index.js';

/** `members_user_organization_active_index`, declared by the schema and the snapshot of `0015`. */
const MEMBER_USER_ORGANIZATION_INDEX: ConcurrentIndex = {
  table: 'members',
  name: 'members_user_organization_active_index',
  columns: ['user_id', 'organization_id', 'id'],
  where: 'removed_at is null',
  catalogPredicate: '(removed_at IS NULL)',
  tableMigration: 'members',
  description: 'account and organization index of the active members',
  replaces: 'members_user_active_index',
};

/**
 * Builds `members_user_organization_active_index` (`user_id`, `organization_id`, `id`) where
 * `removed_at is null` concurrently once the Drizzle transaction commits, then drops
 * `members_user_active_index` (`user_id`) concurrently (`finishConcurrentIndex`, which retries a
 * lock timeout of either step). The memberships of an account then read from the index alone, from
 * the cursor, in order. The older index goes only once the new one is valid, since its every query
 * (an equality on `user_id` of the active rows) can use the new one: with both present, the
 * planner, misled by the row-level security predicate, keeps sorting all the active memberships of
 * an account on the first page. Both steps are idempotent; the release before keeps working on the
 * new index after a rollback.
 *
 * @throws When another migrator holds the lock, the table is missing, the index differs, or the
 * finalization fails otherwise or keeps timing out on its lock waits.
 */
export function finishMemberUserOrganizationIndex(
  client: pg.PoolClient,
  report?: LockTimeoutRetryReporter,
): Promise<void> {
  return finishConcurrentIndex(client, MEMBER_USER_ORGANIZATION_INDEX, report);
}
