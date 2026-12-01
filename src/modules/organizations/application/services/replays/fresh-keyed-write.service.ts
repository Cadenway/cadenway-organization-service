import type { RecentReplayWrites } from '../../models/replays/recent-replay-writes.model.js';
import type { ReplayScope } from '../../models/replays/replay-scope.model.js';
import { OrganizationRefusal } from '../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';

/**
 * Constant FRESH_KEYED_WRITES_PER_HOUR
 *
 * @description
 * How many fresh keyed writes of one operation (a rotation of the invitation link, a request of
 * transfer) an organization may record in any hour: each one keeps a replay record for 24 hours,
 * so this bounds the records a tenant holds (1,440 per operation at most) and the rate the purge
 * must follow. Replays never count. Revisit with production figures.
 *
 * @type {number}
 */
export const FRESH_KEYED_WRITES_PER_HOUR: number = 60;

/**
 * Function assertFreshKeyedWriteAvailable
 *
 * @description
 * Refuses a fresh keyed write beyond the hourly allowance of its organization and operation, with
 * the instant one becomes available again. Called once the write is serialized for its
 * organization (the slot of the link, the owner's membership for a transfer), after the replay
 * lookup, so a retry of a recorded key replays whatever the allowance.
 *
 * @param {OrganizationsStore} store - The store of the tenant transaction.
 * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
 * @returns {Promise<void>} Resolves when the write may run.
 * @throws {OrganizationRefusal} `keyed-write-rate-limited`.
 */
export async function assertFreshKeyedWriteAvailable(
  store: OrganizationsStore,
  scope: ReplayScope,
): Promise<void> {
  const recent: RecentReplayWrites = await store.requestReplays.recentWrites(
    scope.organizationId,
    scope.operation,
  );
  if (recent.count >= FRESH_KEYED_WRITES_PER_HOUR && recent.oldest !== null) {
    throw new OrganizationRefusal({
      reason: 'keyed-write-rate-limited',
      nextAvailableAt: new Date(recent.oldest.getTime() + 3_600_000),
    });
  }
}
