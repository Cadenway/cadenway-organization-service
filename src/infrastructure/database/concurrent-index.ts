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
  // #endregion
}

/**
 * Builds `index` with `create index concurrently`, so the writes of its table never wait on the
 * build. It mirrors `finishOutboxLeaseMigration` of `@cadenway/nest-messaging`: an invalid index of
 * the expected definition, which an interrupted build leaves, is dropped concurrently and built
 * again; a valid one is kept, so the step is idempotent; an index of another definition under the
 * name stops the migration. A session advisory lock keyed by the index serializes migrators. The
 * caller supplies a dedicated migrator session outside any transaction and releases it afterwards.
 *
 * @throws When another migrator holds the lock, the table is missing, or the index differs.
 */
export async function finishConcurrentIndex(
  client: pg.PoolClient,
  index: ConcurrentIndex,
): Promise<void> {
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
