import { createHash } from 'node:crypto';

import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, sql } from 'drizzle-orm';

import type { RecentReplayWrites } from '../../../../../application/models/replays/recent-replay-writes.model.js';
import type { ReplayOperation } from '../../../../../application/models/replays/replay-operation.model.js';
import type { ReplayRecord } from '../../../../../application/models/replays/replay-record.model.js';
import type { ReplayScope } from '../../../../../application/models/replays/replay-scope.model.js';
import type { RequestReplayRepository } from '../../../../../application/ports/outbound/persistence/replays/request-replay-repository.port.js';
import { requestReplays } from '../../schemas/replays/request-replay.schema.js';

/**
 * Function digestOf
 *
 * @description
 * The SHA-256 digest of a text in lowercase hexadecimal: the store keeps the digests of the keys
 * and of the requests, never the keys.
 *
 * @param {string} value - The text.
 * @returns {string} The digest.
 */
function digestOf(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Class DrizzleRequestReplayRepository
 *
 * @description
 * `RequestReplayRepository` on `request_replays`, in the transaction of its unit of work. A record
 * lives 24 hours from its insert on the database clock (`clock_timestamp()`), which the live read
 * uses too; the purge compares with `statement_timestamp()`, so it range-scans the expiry index.
 */
export class DrizzleRequestReplayRepository implements RequestReplayRepository {
  // #region Properties
  /**
   * Property db
   *
   * @description
   * The Drizzle database of the transaction.
   *
   * @type {TransactionDatabase}
   * @readonly
   */
  private readonly db: TransactionDatabase;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the repository to a transaction.
   *
   * @param {TransactionDatabase} db - The Drizzle database of the transaction.
   * @constructor
   */
  public constructor(db: TransactionDatabase) {
    this.db = db;
  }
  // #endregion

  // #region Methods
  /**
   * Method lockKey
   *
   * @description
   * Tries the transaction advisory lock of the scoped key once (`pg_try_advisory_xact_lock`),
   * never waiting: a request of the same key still running holds it, and the retry answers at once
   * rather than hold a pooled connection; any other contention never takes this lock.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @returns {Promise<boolean>} Whether the lock is held.
   */
  public async lockKey(scope: ReplayScope): Promise<boolean> {
    const lockKey: string = [
      'request-replay',
      scope.organizationId.toLowerCase(),
      scope.actorUserId.toLowerCase(),
      scope.operation,
      digestOf(scope.key),
    ].join(':');
    const result = await this.db.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${lockKey}, 0)) as locked`,
    );
    return result.rows[0]?.locked === true;
  }

  /**
   * Method recentWrites
   *
   * @description
   * Counts the records of an organization and an operation written in the last hour, by
   * `request_replays_organization_recent_index`.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {ReplayOperation} operation - The keyed write.
   * @returns {Promise<RecentReplayWrites>} The count and the oldest instant.
   */
  public async recentWrites(
    organizationId: string,
    operation: ReplayOperation,
  ): Promise<RecentReplayWrites> {
    const rows: { count: number; oldest: Date | null }[] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${requestReplays.createdAt})`.mapWith(
          (value: string | Date | null): Date | null => (value === null ? null : new Date(value)),
        ),
      })
      .from(requestReplays)
      .where(
        and(
          eq(requestReplays.organizationId, organizationId),
          eq(requestReplays.operation, operation),
          sql`${requestReplays.createdAt} > clock_timestamp() - interval '1 hour'`,
        ),
      );
    return { count: rows[0]?.count ?? 0, oldest: rows[0]?.oldest ?? null };
  }

  /**
   * Method findLive
   *
   * @description
   * Reads the record of a key by its primary key, when it has not expired.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @param {string} request - The canonical form of the request at hand.
   * @returns {Promise<ReplayRecord | null>} The record, or `null`.
   */
  public async findLive(scope: ReplayScope, request: string): Promise<ReplayRecord | null> {
    const rows: {
      requestDigest: string;
      resourceId: string;
      response: string;
    }[] = await this.db
      .select({
        requestDigest: requestReplays.requestDigest,
        resourceId: requestReplays.resourceId,
        response: requestReplays.response,
      })
      .from(requestReplays)
      .where(
        and(
          eq(requestReplays.organizationId, scope.organizationId),
          eq(requestReplays.actorUserId, scope.actorUserId),
          eq(requestReplays.operation, scope.operation),
          eq(requestReplays.keyDigest, digestOf(scope.key)),
          sql`${requestReplays.expiresAt} > clock_timestamp()`,
        ),
      )
      .limit(1);
    const row = rows[0];
    return row === undefined
      ? null
      : {
          sameRequest: row.requestDigest === digestOf(request),
          resourceId: row.resourceId,
          response: row.response,
        };
  }

  /**
   * Method record
   *
   * @description
   * Inserts the record of a key, or replaces its expired one.
   *
   * @param {ReplayScope} scope - The organization, the actor, the operation and the key.
   * @param {string} request - The canonical form of the request.
   * @param {string} resourceId - The link or the transfer the answer names.
   * @param {string} response - The answer to replay.
   * @returns {Promise<void>} Resolves once written.
   */
  public async record(
    scope: ReplayScope,
    request: string,
    resourceId: string,
    response: string,
  ): Promise<void> {
    const expiresAt = sql`clock_timestamp() + interval '24 hours'`;
    await this.db
      .insert(requestReplays)
      .values({
        organizationId: scope.organizationId,
        actorUserId: scope.actorUserId.toLowerCase(),
        operation: scope.operation,
        keyDigest: digestOf(scope.key),
        requestDigest: digestOf(request),
        resourceId,
        response,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [
          requestReplays.organizationId,
          requestReplays.actorUserId,
          requestReplays.operation,
          requestReplays.keyDigest,
        ],
        set: {
          requestDigest: digestOf(request),
          resourceId,
          response,
          expiresAt,
          createdAt: sql`now()`,
        },
      });
  }

  /**
   * Method purgeExpired
   *
   * @description
   * Selects, limits and locks the oldest expired records once in a materialized CTE, skipping the
   * rows another transaction holds, then deletes them by primary key.
   *
   * @param {number} limit - The most rows to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  public async purgeExpired(limit: number): Promise<number> {
    const result = await this.db.execute(sql`
      with expired as materialized (
        select organization_id, actor_user_id, operation, key_digest
        from request_replays
        where expires_at < statement_timestamp()
        order by expires_at
        limit ${limit}
        for update skip locked
      )
      delete from request_replays as r
      using expired
      where r.organization_id = expired.organization_id
        and r.actor_user_id = expired.actor_user_id
        and r.operation = expired.operation
        and r.key_digest = expired.key_digest`);
    return result.rowCount ?? 0;
  }
  // #endregion
}
