import type { RecentReplayWrites } from '../../../../models/replays/recent-replay-writes.model.js';
import type { ReplayOperation } from '../../../../models/replays/replay-operation.model.js';
import type { ReplayRecord } from '../../../../models/replays/replay-record.model.js';
import type { ReplayScope } from '../../../../models/replays/replay-scope.model.js';

/**
 * Interface RequestReplayRepository
 *
 * @description
 * The replay records of the keyed writes of the invitation link and of the transfer of ownership,
 * written in the transaction of the write they record, under the lock that write takes first, so
 * that a retry with the same key waits for the original and then finds its record.
 */
export interface RequestReplayRepository {
  // #region Methods
  /**
   * Method lockKey
   *
   * @description
   * Tries the transaction lock of one scoped key, held until the commit, without waiting: the
   * requests of one key never run together, and a retry while the original runs is told so at once.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @returns {Promise<boolean>} `true` once held; `false` while the request of the same key holds it.
   */
  lockKey(scope: ReplayScope): Promise<boolean>;

  /**
   * Method recentWrites
   *
   * @description
   * How many records of one operation an organization wrote in the last hour, on the database
   * clock, and when the oldest of them was written.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {ReplayOperation} operation - The keyed write.
   * @returns {Promise<RecentReplayWrites>} The count and the oldest instant.
   */
  recentWrites(organizationId: string, operation: ReplayOperation): Promise<RecentReplayWrites>;

  /**
   * Method findLive
   *
   * @description
   * The record of a key still inside its 24 hours on the database clock, compared with the
   * canonical form of the request at hand.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @param {string} request - The canonical form of the request at hand.
   * @returns {Promise<ReplayRecord | null>} The record, or `null` for a key without one.
   */
  findLive(scope: ReplayScope, request: string): Promise<ReplayRecord | null>;

  /**
   * Method record
   *
   * @description
   * Stores the answer of a write for 24 hours from now on the database clock, replacing an expired
   * record of the same key.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @param {string} request - The canonical form of the request.
   * @param {string} resourceId - The link or the transfer the answer names.
   * @param {string} response - The answer to replay.
   * @returns {Promise<void>} Resolves once written.
   */
  record(scope: ReplayScope, request: string, resourceId: string, response: string): Promise<void>;

  /**
   * Method purgeExpired
   *
   * @description
   * Deletes at most `limit` expired records of any organization, oldest first, skipping the rows
   * another transaction holds. A system statement.
   *
   * @param {number} limit - The most rows to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  purgeExpired(limit: number): Promise<number>;
  // #endregion
}
