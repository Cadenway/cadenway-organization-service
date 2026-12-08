import { createHash } from 'node:crypto';

import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { LeaseDeadline } from '../../../../../application/models/invitations/lease-deadline.model.js';
import type { KeyedCreationAnswer } from '../../../../../application/models/organizations/keyed-creation-answer.model.js';
import type { OrganizationCreationReplayKey } from '../../../../../application/models/organizations/organization-creation-replay-key.model.js';
import type { StoredOrganizationCreation } from '../../../../../application/models/organizations/stored-organization-creation.model.js';
import type { OrganizationCreationReplayRepository } from '../../../../../application/ports/outbound/persistence/organizations/organization-creation-replay-repository.port.js';
import {
  KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS,
  KEYED_ORGANIZATION_CREATION_LEASE_MS,
  KEYED_ORGANIZATION_CREATION_REPLAY_MS,
} from '../../../../../domain/policies/organizations/keyed-organization-creation.policy.js';
import type { KeyedOrganizationCreationUsage } from '../../../../../domain/value-objects/organizations/keyed-organization-creation-usage.value-object.js';
import type { OrganizationCreationRequest } from '../../../../../domain/value-objects/organizations/organization-creation-request.value-object.js';
import {
  fromStoredAnswer,
  toStoredAnswer,
} from '../../mappers/organizations/keyed-creation-answer.mapper.js';
import { isLockTimeout } from '../../mappers/postgres/lock-timeout.mapper.js';
import { organizationCreationReplays } from '../../schemas/organizations/organization-creation-replay.schema.js';
import { leaseTimeoutsOf } from '../invitations/drizzle-invitation-batch-replay.repository.js';
import type { LeaseTimeouts } from '../invitations/drizzle-invitation-batch-replay.repository.js';

/**
 * Constant REPLAY_CLOCK
 *
 * @description
 * The clock a lease and a replay window are written and read on: the database's, at the moment of
 * the call (`clock_timestamp()`), so neither the clock of an instance nor the time a creation waited
 * on its locks moves them.
 *
 * @type {SQL<Date>}
 */
const REPLAY_CLOCK: SQL<Date> = sql<Date>`clock_timestamp()`;

/**
 * Constant REPLAY_WINDOW
 *
 * @description
 * `KEYED_ORGANIZATION_CREATION_REPLAY_MS` as a PostgreSQL interval.
 *
 * @type {SQL}
 */
const REPLAY_WINDOW: SQL = sql`make_interval(secs => ${KEYED_ORGANIZATION_CREATION_REPLAY_MS / 1000})`;

/**
 * Constant LEASE_WINDOW
 *
 * @description
 * `KEYED_ORGANIZATION_CREATION_LEASE_MS` as a PostgreSQL interval.
 *
 * @type {SQL}
 */
const LEASE_WINDOW: SQL = sql`make_interval(secs => ${KEYED_ORGANIZATION_CREATION_LEASE_MS / 1000})`;

/**
 * Constant COMMIT_MARGIN
 *
 * @description
 * `KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS` as a PostgreSQL interval.
 *
 * @type {SQL}
 */
const COMMIT_MARGIN: SQL = sql`make_interval(secs => ${KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS / 1000})`;

/**
 * Constant LEASE_ENFORCEMENT_SETTING
 *
 * @description
 * The transaction-local setting by which a keyed creation opts its transaction into the deferred
 * trigger `organization_creation_replays_record_within_lease` of `0024`.
 *
 * @type {string}
 */
const LEASE_ENFORCEMENT_SETTING: string = 'cadenway.organization_creation_lease_enforced';

/**
 * Constant RESERVATION_LOCK_TIMEOUT
 *
 * @description
 * The `lock_timeout` of a reservation's statements: a backstop, far below the 5 s of the
 * application role, so a reservation that would wait on a transaction holding the key's row gives
 * up at once instead of holding a pooled connection.
 *
 * @type {string}
 */
const RESERVATION_LOCK_TIMEOUT: string = '100ms';

/**
 * Function digestOf
 *
 * @description
 * The SHA-256 digest, in hexadecimal, under which a key or a canonical request is stored: neither
 * the key the client chose nor the form reaches these columns.
 *
 * @param {string} value - The key, or the canonical form of a request.
 * @returns {string} Its digest.
 */
function digestOf(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Function budgetLockKeyOf
 *
 * @description
 * The text whose 64-bit hash keys the transaction advisory lock that serializes the admissions of
 * the keyed creations of a user.
 *
 * @param {string} actorUserId - The user.
 * @returns {string} The key of its lock.
 */
export function organizationCreationBudgetLockKeyOf(actorUserId: string): string {
  return `organization-creation-budget:${actorUserId.toLowerCase()}`;
}

/**
 * Function keyOf
 *
 * @description
 * The condition that names the row of a scoped key, by its primary key.
 *
 * @param {OrganizationCreationReplayKey} key - The scoped key.
 * @returns {SQL | undefined} The condition.
 */
function keyOf(key: OrganizationCreationReplayKey): SQL | undefined {
  return and(
    eq(organizationCreationReplays.actorUserId, key.actorUserId),
    eq(organizationCreationReplays.keyDigest, digestOf(key.key)),
  );
}

/**
 * Function boundedDeleteOf
 *
 * @description
 * A delete of at most `limit` rows matching `condition`, oldest first, skipping the rows another
 * transaction holds: the candidates are selected, limited and locked once, in a materialized CTE,
 * then deleted by primary key.
 *
 * @param {SQL} condition - Which rows may go.
 * @param {number} limit - The most rows the statement deletes.
 * @returns {SQL} The statement.
 */
function boundedDeleteOf(condition: SQL, limit: number): SQL {
  return sql`with candidates as materialized (
      select actor_user_id, key_digest from ${organizationCreationReplays}
      where ${condition}
      order by expires_at
      limit ${limit}
      for update skip locked)
    delete from ${organizationCreationReplays} as replay using candidates
    where replay.actor_user_id = candidates.actor_user_id
      and replay.key_digest = candidates.key_digest`;
}

/**
 * Function expiredOrganizationCreationPurgeOf
 *
 * @description
 * One bounded delete of the rows whose time ran out at `statement_timestamp()`, records past their
 * 24 hours and reservations past their lease: at most `limit`, oldest first, by
 * `organization_creation_replays_expiry_index`, skipping the rows another transaction holds.
 *
 * @param {number} limit - The most rows the statement deletes.
 * @returns {SQL} The statement.
 */
export function expiredOrganizationCreationPurgeOf(limit: number): SQL {
  return boundedDeleteOf(sql`expires_at <= statement_timestamp()`, limit);
}

/**
 * Function keyedCreationUsageOf
 *
 * @description
 * The read of the replay record budget of a user, one statement and so one snapshot: its
 * reservations under a live lease at `cutoff`, counted up to `budget` by
 * `organization_creation_replays_reservation_index`, then the expiries of its newest live records,
 * backward from the newest by `organization_creation_replays_actor_expiry_index`, no more than the
 * places the reservations leave. Expiries come back in whole milliseconds, rounded up, so a place
 * is never announced before it frees up.
 *
 * @param {string} actorUserId - The user.
 * @param {number} budget - The replay record budget.
 * @param {SQL} cutoff - The instant of the read.
 * @returns {SQL} The statement, answering `running`, `read_at` and `stored` (epoch milliseconds).
 */
export function keyedCreationUsageOf(actorUserId: string, budget: number, cutoff: SQL): SQL {
  return sql`with running as materialized (
      select count(*)::int as count from (
        select 1 from ${organizationCreationReplays}
        where actor_user_id = ${actorUserId}::uuid and state = 'reserved'
          and expires_at > ${cutoff}
        limit ${budget}::int) as live),
    stored as materialized (
      select expires_at from ${organizationCreationReplays}
      where actor_user_id = ${actorUserId}::uuid
        and expires_at > ${cutoff}
        and state = 'committed'
      order by expires_at desc
      limit greatest(${budget}::int - (select count from running), 0))
    select (select count from running) as running,
      floor(extract(epoch from ${cutoff}) * 1000)::float8 as read_at,
      coalesce(
        (select json_agg(ceil(extract(epoch from expires_at) * 1000)::float8) from stored),
        '[]'::json) as stored`;
}

/**
 * Class DrizzleOrganizationCreationReplayRepository
 *
 * @description
 * `OrganizationCreationReplayRepository` on `organization_creation_replays`, in the system
 * transactions of its unit of work, every statement naming its user. A reservation is a `reserved`
 * row with a `lease_id` and a 30-second lease; the creation's transaction turns it into a
 * `committed` record by its `lease_id`; a failed creation deletes it. The reservations of a user are
 * serialized by a transaction advisory lock tried without waiting, so the check of the budget and
 * the reservation are one step and two requests of one key never both reserve it. Every instant is
 * the database's `clock_timestamp()`, except in the purge, which compares with
 * `statement_timestamp()` to range-scan its index.
 */
export class DrizzleOrganizationCreationReplayRepository implements OrganizationCreationReplayRepository {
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
   * Method findLive
   *
   * @description
   * Loads the reservation or record of the scoped key that expires after `clock_timestamp()`,
   * without a lock, and whether its fingerprint is the one of the request at hand.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {OrganizationCreationRequest} request - The request at hand.
   * @returns {Promise<StoredOrganizationCreation | null>} The reservation or record, or `null`.
   */
  public async findLive(
    key: OrganizationCreationReplayKey,
    request: OrganizationCreationRequest,
  ): Promise<StoredOrganizationCreation | null> {
    const rows = await this.db
      .select({
        state: organizationCreationReplays.state,
        requestDigest: organizationCreationReplays.requestDigest,
        answer: organizationCreationReplays.answer,
      })
      .from(organizationCreationReplays)
      .where(and(keyOf(key), gt(organizationCreationReplays.expiresAt, REPLAY_CLOCK)))
      .limit(1);
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    const answer: KeyedCreationAnswer | null =
      row.state === 'committed' && row.answer !== null ? fromStoredAnswer(row.answer) : null;
    return {
      state: row.state,
      sameRequest: row.requestDigest === digestOf(request.canonical),
      answer,
    };
  }

  /**
   * Method tryLockBudget
   *
   * @description
   * Tries, without waiting, the transaction advisory lock on the reservations of the user
   * (`pg_try_advisory_xact_lock`). Only the short reservation transactions take it.
   *
   * @param {string} actorUserId - The user.
   * @returns {Promise<boolean>} `true` once held, `false` when another admission holds it.
   */
  public async tryLockBudget(actorUserId: string): Promise<boolean> {
    const lock = await this.db.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${organizationCreationBudgetLockKeyOf(actorUserId)}, 0)) as acquired`,
    );
    return lock.rows[0]?.acquired === true;
  }

  /**
   * Method usage
   *
   * @description
   * First deletes at most `budget` reservations of the user past their lease that no transaction
   * holds (abandoned by construction: their creation can no longer record its answer), then counts,
   * in one statement, its reservations under a live lease and the expiries of its newest live
   * records (`keyedCreationUsageOf`), both judged at one instant read once on the database clock.
   *
   * @param {string} actorUserId - The user.
   * @param {number} budget - The replay record budget.
   * @returns {Promise<KeyedOrganizationCreationUsage>} The usage.
   */
  public async usage(actorUserId: string, budget: number): Promise<KeyedOrganizationCreationUsage> {
    const instant = await this.db.execute<{ cutoff: string }>(
      sql`select statement_timestamp()::text as cutoff`,
    );
    const cutoff: SQL = sql`${instant.rows[0]?.cutoff ?? 'now'}::timestamptz`;
    await this.db.execute(
      boundedDeleteOf(
        sql`actor_user_id = ${actorUserId}::uuid and state = 'reserved' and expires_at <= ${cutoff}`,
        budget,
      ),
    );
    const result = await this.db.execute<{ running: number; read_at: number; stored: number[] }>(
      keyedCreationUsageOf(actorUserId, budget, cutoff),
    );
    const row = result.rows[0];
    return {
      running: row?.running ?? 0,
      newestStoredExpiries: (row?.stored ?? []).map((epochMs: number) => new Date(epochMs)),
      readAt: new Date(row?.read_at ?? 0),
    };
  }

  /**
   * Method reserve
   *
   * @description
   * Reserves the key under the admission lock of the user, which serializes every reservation of
   * the user, so no other reservation of the key runs meanwhile. In a savepoint under a
   * `lock_timeout` of `RESERVATION_LOCK_TIMEOUT`, a backstop: a row of the key whose time ran out
   * and that no transaction holds is taken over (`for update skip locked`); a plain read then keeps
   * a live or held row; only a key without any row gets an insert. A wait that reaches the timeout
   * rolls the savepoint back and answers `null`.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {OrganizationCreationRequest} request - The request.
   * @returns {Promise<string | null>} The id of the lease, or `null` when the key is not free.
   */
  public async reserve(
    key: OrganizationCreationReplayKey,
    request: OrganizationCreationRequest,
  ): Promise<string | null> {
    await this.db.execute(
      sql`select set_config('lock_timeout', ${RESERVATION_LOCK_TIMEOUT}, true)`,
    );
    await this.db.execute(sql`savepoint organization_creation_reservation`);
    try {
      const leaseId: string | null = await this.reserveFree(key, request);
      await this.db.execute(sql`release savepoint organization_creation_reservation`);
      return leaseId;
    } catch (error) {
      if (!isLockTimeout(error)) {
        throw error;
      }
      await this.db.execute(sql`rollback to savepoint organization_creation_reservation`);
      return null;
    }
  }

  /**
   * Method reserveFree
   *
   * @description
   * Takes over the expired row of the key that no transaction holds, keeps a live or held row, or
   * inserts the reservation of a key without any row.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {OrganizationCreationRequest} request - The request.
   * @returns {Promise<string | null>} The id of the lease, or `null` when the key is not free.
   */
  private async reserveFree(
    key: OrganizationCreationReplayKey,
    request: OrganizationCreationRequest,
  ): Promise<string | null> {
    const requestDigest: string = digestOf(request.canonical);
    const keyDigest: string = digestOf(key.key);
    const taken = await this.db.execute<{ lease_id: string }>(
      sql`with expired as materialized (
          select actor_user_id, key_digest from ${organizationCreationReplays}
          where actor_user_id = ${key.actorUserId}::uuid
            and key_digest = ${keyDigest}
            and expires_at <= ${REPLAY_CLOCK}
          for update skip locked)
        update ${organizationCreationReplays} as replay
        set request_digest = ${requestDigest}, state = 'reserved', lease_id = uuidv7(),
            answer = null, expires_at = ${REPLAY_CLOCK} + ${LEASE_WINDOW}, created_at = now()
        from expired
        where replay.actor_user_id = expired.actor_user_id
          and replay.key_digest = expired.key_digest
        returning replay.lease_id`,
    );
    if (taken.rows[0]?.lease_id !== undefined) {
      return taken.rows[0].lease_id;
    }
    // A row of the key that is live, or held by the transaction of its creation, keeps the key.
    const existing: { readonly keyDigest: string }[] = await this.db
      .select({ keyDigest: organizationCreationReplays.keyDigest })
      .from(organizationCreationReplays)
      .where(keyOf(key))
      .limit(1);
    if (existing.length > 0) {
      return null;
    }
    const inserted: { readonly leaseId: string | null }[] = await this.db
      .insert(organizationCreationReplays)
      .values({
        actorUserId: key.actorUserId,
        keyDigest,
        requestDigest,
        state: 'reserved',
        leaseId: sql`uuidv7()`,
        answer: null,
        expiresAt: sql`${REPLAY_CLOCK} + ${LEASE_WINDOW}`,
      })
      .onConflictDoNothing()
      .returning({ leaseId: organizationCreationReplays.leaseId });
    return inserted[0]?.leaseId ?? null;
  }

  /**
   * Method bound
   *
   * @description
   * Reads, without a lock, the lease of `leaseId` as its reservation committed it, and bounds the
   * rest of the creation's transaction by it: `statement_timeout` and
   * `idle_in_transaction_session_timeout` each become the shortest of the time left before the
   * lease's end less the commit margin and the session's own limits (`leaseTimeoutsOf`). It also
   * sets `cadenway.organization_creation_lease_enforced` for the transaction, which opts it into the
   * deferred trigger of `0024`.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation holds.
   * @returns {Promise<LeaseDeadline | null>} Where the lease governs the timeouts, or `null` when
   * the lease is no longer the creation's, or leaves less than the margin.
   */
  public async bound(
    key: OrganizationCreationReplayKey,
    leaseId: string,
  ): Promise<LeaseDeadline | null> {
    const result = await this.db.execute<{
      left_ms: number;
      statement_ms: number;
      idle_ms: number;
    }>(
      sql`select
          floor(extract(epoch from (expires_at - ${COMMIT_MARGIN} - ${REPLAY_CLOCK})) * 1000)::float8
            as left_ms,
          (select setting::float8 from pg_settings where name = 'statement_timeout') as statement_ms,
          (select setting::float8 from pg_settings
           where name = 'idle_in_transaction_session_timeout') as idle_ms
        from ${organizationCreationReplays}
        where actor_user_id = ${key.actorUserId}::uuid
          and key_digest = ${digestOf(key.key)}
          and state = 'reserved' and lease_id = ${leaseId}::uuid`,
    );
    const row = result.rows[0];
    if (row === undefined || row.left_ms <= 0) {
      return null;
    }
    const timeouts: LeaseTimeouts = leaseTimeoutsOf(row.left_ms, row.statement_ms, row.idle_ms);
    await this.db.execute(
      sql`select set_config('statement_timeout', ${String(timeouts.statementMs)}, true),
        set_config('idle_in_transaction_session_timeout', ${String(timeouts.idleMs)}, true),
        set_config(${LEASE_ENFORCEMENT_SETTING}, 'on', true)`,
    );
    return { governsStatements: timeouts.governsStatements, governsIdle: timeouts.governsIdle };
  }

  /**
   * Method isolate
   *
   * @description
   * Runs the work in the savepoint `organization_creation`, released when it resolves and rolled
   * back when it throws, then rethrows: what the work wrote goes, the transaction goes on.
   *
   * @param {() => Promise<TResult>} work - The creation.
   * @returns {Promise<TResult>} What it resolved with.
   */
  public async isolate<TResult>(work: () => Promise<TResult>): Promise<TResult> {
    await this.db.execute(sql`savepoint organization_creation`);
    let result: TResult;
    try {
      result = await work();
    } catch (error) {
      try {
        await this.db.execute(sql`rollback to savepoint organization_creation`);
      } catch {
        // The transaction is lost (its connection ended): the original error tells why, and the
        // whole transaction rolls back.
      }
      throw error;
    }
    await this.db.execute(sql`release savepoint organization_creation`);
    return result;
  }

  /**
   * Method complete
   *
   * @description
   * Turns the reservation of `leaseId` into the record of the final answer, live until 24 hours
   * after the end of the lease, which the commit precedes (the deferred trigger of `0024` refuses a
   * later COMMIT), so a record never ends before its 24 hours from the commit. Only while the
   * database clock is still `KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS` or more before the end of
   * the lease.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation holds.
   * @param {OrganizationCreationRequest} request - The request.
   * @param {KeyedCreationAnswer} answer - The final answer.
   * @returns {Promise<boolean>} `false` when the lease is no longer the creation's or too close to
   * its end: the creation then rolls back.
   */
  public async complete(
    key: OrganizationCreationReplayKey,
    leaseId: string,
    request: OrganizationCreationRequest,
    answer: KeyedCreationAnswer,
  ): Promise<boolean> {
    const rows: { readonly keyDigest: string }[] = await this.db
      .update(organizationCreationReplays)
      .set({
        state: 'committed',
        leaseId: null,
        requestDigest: digestOf(request.canonical),
        answer: toStoredAnswer(answer),
        expiresAt: sql`${organizationCreationReplays.expiresAt} + ${REPLAY_WINDOW}`,
      })
      .where(
        and(
          keyOf(key),
          eq(organizationCreationReplays.state, 'reserved'),
          eq(organizationCreationReplays.leaseId, leaseId),
          sql`${REPLAY_CLOCK} <= ${organizationCreationReplays.expiresAt} - ${COMMIT_MARGIN}`,
        ),
      )
      .returning({ keyDigest: organizationCreationReplays.keyDigest });
    return rows.length === 1;
  }

  /**
   * Method release
   *
   * @description
   * Deletes the reservation of `leaseId`, if it is still there.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation held.
   * @returns {Promise<void>} Resolves once deleted.
   */
  public async release(key: OrganizationCreationReplayKey, leaseId: string): Promise<void> {
    await this.db
      .delete(organizationCreationReplays)
      .where(
        and(
          keyOf(key),
          eq(organizationCreationReplays.state, 'reserved'),
          eq(organizationCreationReplays.leaseId, leaseId),
        ),
      );
  }
  // #endregion
}
