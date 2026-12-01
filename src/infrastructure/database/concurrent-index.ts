import type pg from 'pg';

/**
 * What the catalog holds under the name of an index: nothing, the expected definition built
 * (`valid`) or left unusable by an interrupted concurrent build (`invalid`), or another one.
 */
type IndexState = 'missing' | 'valid' | 'invalid' | 'divergent';

/**
 * A partial B-tree index of a `public` table that a migration declares in its schema and snapshot
 * but leaves to `src/migrate.ts` to build concurrently, after the Drizzle transaction commits. All
 * names are constants of this service, never input.
 */
export interface ConcurrentIndex {
  // #region Properties
  /** Table of the `public` schema the index belongs to. */
  readonly table: string;

  /** Name of the index. */
  readonly name: string;

  /** Key columns, in order, all ascending. */
  readonly columns: readonly string[];

  /** The predicate as SQL, for `create index`. */
  readonly where: string;

  /** The predicate as `pg_get_expr` prints it, to compare with the catalog. */
  readonly catalogPredicate: string;

  /** The migration that creates the table, named when the table is missing. */
  readonly tableMigration: string;

  /** What the index is, for the error messages. */
  readonly description: string;

  /** An older index of the table this one replaces, dropped concurrently once this one is valid. */
  readonly replaces?: string;
  // #endregion
}

/** A lock timeout that the finalization of an index waits out before its next attempt. */
export interface LockTimeoutRetry {
  // #region Properties
  /** Name of the index being finished. */
  readonly index: string;

  /** The attempt about to run, from 2. */
  readonly nextAttempt: number;

  /** Attempts in all, the first included. */
  readonly attempts: number;

  /** Pause before the next attempt, in milliseconds. */
  readonly delayMs: number;
  // #endregion
}

/** Receives each lock timeout retry of a finalization, for the migrator to log it. */
export type LockTimeoutRetryReporter = (retry: LockTimeoutRetry) => void;

/**
 * The lock waits of a finalization reached the role's `lock_timeout` on every attempt: a transient
 * failure (a long transaction held the table), worth running the migrator again. Nothing was
 * dropped. `cause` is the last `55P03` error.
 */
export class ConcurrentIndexLockTimeoutError extends Error {
  // #region Constructor
  /** Names the index and the attempts made. */
  public constructor(index: string, attempts: number, cause: unknown) {
    super(
      `The lock waits of the ${index} finalization timed out on all ${String(attempts)} attempts; run the migrator again.`,
      { cause },
    );
    this.name = 'ConcurrentIndexLockTimeoutError';
  }
  // #endregion
}

/** SQLSTATE `lock_not_available`, raised when a lock wait reaches the role's `lock_timeout`. */
const LOCK_NOT_AVAILABLE = '55P03';

/** SQLSTATE `deadlock_detected`, raised on the transaction PostgreSQL aborts to break a deadlock. */
const DEADLOCK_DETECTED = '40P01';

/** Attempts of one finalization, the first included. */
const LOCK_TIMEOUT_ATTEMPTS = 5;

/** Pause before the first retry, doubled before each next one: 1, 2, 4 then 8 seconds. */
const FIRST_RETRY_DELAY_MS = 1_000;

/**
 * Builds `index` with `create index concurrently`, so the writes of its table never wait on the
 * build, then drops the index it `replaces`, concurrently too. It mirrors
 * `finishOutboxLeaseMigration` of `@cadenway/nest-messaging`: an invalid index of the expected
 * definition, which an interrupted build leaves, is dropped concurrently and built again; a valid
 * one is kept, so the step is idempotent; an index of another definition under the name stops the
 * migration and drops nothing. A session advisory lock keyed by the index serializes migrators.
 *
 * Each concurrent statement first waits for a lock on the table, bounded by the role's
 * `lock_timeout` (5 s for the migrator). A wait that reaches it (`55P03`, a long transaction on the
 * table) is transient: the whole finalization runs again, catalog read included, after 1, 2, 4 then
 * 8 seconds, five attempts in all, so a migration is not lost to one busy moment; each retry is
 * reported. The fifth lock timeout throws `ConcurrentIndexLockTimeoutError`; any other error stops
 * the migration as it is.
 *
 * `create index concurrently if not exists` does nothing when an index of that name appeared after
 * the catalog read, so the catalog is read again once the build ends: anything but the expected
 * definition, valid, stops the migration before the replaced index is dropped. The caller supplies
 * a dedicated migrator session outside any transaction and releases it afterwards.
 *
 * @throws {ConcurrentIndexLockTimeoutError} When the lock waits time out on all five attempts.
 * @throws When another migrator holds the lock, the table is missing, the index differs or is not
 * valid after the build, or a statement fails otherwise.
 */
export function finishConcurrentIndex(
  client: pg.PoolClient,
  index: ConcurrentIndex,
  report?: LockTimeoutRetryReporter,
): Promise<void> {
  return retryOnLockTimeout(index.name, () => finishOnce(client, index), report);
}

/**
 * Runs an idempotent step of the migrator (`work`, which must read the catalog again on each run,
 * or roll back whole) and runs it again when it fails on the role's `lock_timeout` (`55P03`) or as
 * the victim of a deadlock (`40P01`): after 1, 2, 4
 * then 8 seconds, five attempts in all, each retry reported under `index`. The fifth lock timeout
 * throws `ConcurrentIndexLockTimeoutError`; any other error passes through at once.
 *
 * @throws {ConcurrentIndexLockTimeoutError} When the lock waits time out on all five attempts.
 */
export async function retryOnLockTimeout(
  index: string,
  work: () => Promise<void>,
  report: LockTimeoutRetryReporter = (): void => undefined,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await work();
      return;
    } catch (error) {
      if (!isLockTimeout(error)) throw error;
      if (attempt === LOCK_TIMEOUT_ATTEMPTS) {
        throw new ConcurrentIndexLockTimeoutError(index, LOCK_TIMEOUT_ATTEMPTS, error);
      }
      const delayMs = FIRST_RETRY_DELAY_MS * 2 ** (attempt - 1);
      report({ index, nextAttempt: attempt + 1, attempts: LOCK_TIMEOUT_ATTEMPTS, delayMs });
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Whether a statement failed on a transient lock wait: the role's `lock_timeout` (`55P03`), or
 * PostgreSQL chose it as the victim of a deadlock (`40P01`, a migration transaction whose lock
 * order crossed a live one). Both leave nothing applied, so the work runs again. The error may be
 * wrapped (Drizzle's `DrizzleQueryError`): its `cause` chain is read.
 */
function isLockTimeout(error: unknown): boolean {
  for (let current: unknown = error; typeof current === 'object' && current !== null;) {
    const { code, cause } = current as { readonly code?: unknown; readonly cause?: unknown };
    if (code === LOCK_NOT_AVAILABLE || code === DEADLOCK_DETECTED) return true;
    current = cause;
  }
  return false;
}

/** One attempt of the finalization, under the advisory lock of the index. */
async function finishOnce(client: pg.PoolClient, index: ConcurrentIndex): Promise<void> {
  const lockKey = `organization-service:${index.name}`;
  const lock = await client.query<{ acquired: boolean }>(
    'select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired',
    [lockKey],
  );
  if (lock.rows[0]?.acquired !== true) {
    throw new Error(`Another migrator is building the ${index.description}. Retry after it ends.`);
  }
  try {
    const state = await indexState(client, index);
    if (state === undefined) {
      throw new Error(
        `Apply the ${index.tableMigration} migration before building the ${index.description}.`,
      );
    }
    if (state === 'divergent') {
      throw new Error(
        `The ${index.description} differs from the expected definition: (${index.columns.join(', ')}) where ${index.where}.`,
      );
    }
    if (state === 'invalid') {
      await client.query(`drop index concurrently if exists public.${index.name}`);
    }
    if (state !== 'valid') {
      await client.query(`create index concurrently if not exists ${index.name}
        on public.${index.table} using btree (${index.columns.join(', ')})
        where ${index.where}`);
      const built = await indexState(client, index);
      if (built !== 'valid') {
        throw new Error(
          `The ${index.description} is ${built ?? 'gone with its table'} after its build, not the expected valid (${index.columns.join(', ')}) where ${index.where}; ${index.replaces ?? 'no index'} is kept.`,
        );
      }
    }
    if (index.replaces !== undefined) {
      await client.query(`drop index concurrently if exists public.${index.replaces}`);
    }
  } finally {
    await client.query('select pg_advisory_unlock(hashtextextended($1, 0))', [lockKey]);
  }
}

/** Reads the catalog entry of the index, or `undefined` when its table is absent. */
async function indexState(
  client: pg.PoolClient,
  index: ConcurrentIndex,
): Promise<IndexState | undefined> {
  const { rows } = await client.query<{ index_state: IndexState }>(
    `select case
       when index_name.oid is null then 'missing'
       when (
         candidate.indrelid = owner.oid
         and access_method.amname = 'btree'
         and not candidate.indisunique
         and candidate.indnkeyatts = cardinality($3::text[])
         and candidate.indnatts = cardinality($3::text[])
         and (select bool_and(option = 0) from unnest(candidate.indoption::int2[]) as option)
         and array(
           select pg_get_indexdef(candidate.indexrelid, position, false)
           from generate_series(1, candidate.indnkeyatts) as position
           order by position
         ) = $3::text[]
         and pg_get_expr(candidate.indpred, candidate.indrelid) = $4
       ) is not true then 'divergent'
       when candidate.indisvalid and candidate.indisready then 'valid'
       else 'invalid'
     end as index_state
     from pg_catalog.pg_class as owner
     left join pg_catalog.pg_class as index_name
       on index_name.relnamespace = owner.relnamespace
       and index_name.relname = $2
     left join pg_catalog.pg_index as candidate on candidate.indexrelid = index_name.oid
     left join pg_catalog.pg_am as access_method on access_method.oid = index_name.relam
     where owner.oid = to_regclass($1)`,
    [`public.${index.table}`, index.name, [...index.columns], index.catalogPredicate],
  );
  return rows[0]?.index_state;
}
