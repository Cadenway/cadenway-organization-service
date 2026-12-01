import type pg from 'pg';

import { finishConcurrentIndex } from './concurrent-index.js';
import type { ConcurrentIndex } from './concurrent-index.js';

/** `members_user_organization_active_index`, declared by the schema and the snapshot of `0015`. */
const MEMBER_USER_ORGANIZATION_INDEX: ConcurrentIndex = {
  table: 'members',
  name: 'members_user_organization_active_index',
  columns: ['user_id', 'organization_id', 'id'],
  where: 'removed_at is null',
  catalogPredicate: '(removed_at IS NULL)',
  tableMigration: 'members',
  description: 'account and organization index of the active members',
};

/**
 * Builds `members_user_organization_active_index` (`user_id`, `organization_id`, `id`) where
 * `removed_at is null` concurrently once the Drizzle transaction commits
 * (`finishConcurrentIndex`), then drops `members_user_active_index` (`user_id`) concurrently. The
 * memberships of an account then read from the index alone, from the cursor, in order. The older
 * index goes only once the new one is valid, since its every query (an equality on `user_id` of
 * the active rows) uses the new one: with both present, the planner, misled by the row-level
 * security predicate, keeps sorting all the active memberships of an account on the first page.
 * Both steps are idempotent; the release before keeps working on the new index after a rollback.
 *
 * @throws When another migrator holds the lock, the table is missing, or the index differs.
 */
export async function finishMemberUserOrganizationIndex(client: pg.PoolClient): Promise<void> {
  await finishConcurrentIndex(client, MEMBER_USER_ORGANIZATION_INDEX);
  await client.query('drop index concurrently if exists public.members_user_active_index');
}
