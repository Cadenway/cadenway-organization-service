import type pg from 'pg';

/**
 * Constant MIGRATION_LOCK
 *
 * @description
 * Database advisory lock key that serializes the finalization across migrator sessions.
 *
 * @type {string}
 */
const MIGRATION_LOCK: string = 'organization-service:invitation-batch-reservation-index';

/**
 * Type IndexState
 *
 * @description
 * What the catalog holds under the name of the index: nothing, the expected definition built
 * (`valid`) or left unusable by an interrupted concurrent build (`invalid`), or another one.
 *
 * @type {'missing' | 'valid' | 'invalid' | 'divergent'}
 */
type IndexState = 'missing' | 'valid' | 'invalid' | 'divergent';

/**
 * Function finishInvitationBatchReservationIndex
 *
 * @description
 * Builds `invitation_batch_replays_reservation_index` (`organization_id`, `expires_at`) where
 * `state = 'reserved'`, declared by the schema and the snapshot of `0013`, after the Drizzle
 * transaction commits, with `create index concurrently`, so the writes of the table never wait on
 * the build. It mirrors `finishOutboxLeaseMigration` of `@cadenway/nest-messaging`: an invalid
 * index of the expected definition, which an interrupted build leaves, is dropped concurrently and
 * built again; a valid one is kept, so the step is idempotent; an index of another definition
 * under the name stops the migration. The caller supplies a dedicated migrator session outside any
 * transaction and releases it afterwards.
 *
 * @param {pg.PoolClient} client - Connected PostgreSQL session outside a transaction.
 * @returns {Promise<void>} Resolves once the expected index is valid.
 * @throws When another migrator holds the lock, the table is missing, or the index differs.
 */
export async function finishInvitationBatchReservationIndex(client: pg.PoolClient): Promise<void> {
  const lock = await client.query<{ acquired: boolean }>(
    'select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired',
    [MIGRATION_LOCK],
  );
  if (lock.rows[0]?.acquired !== true) {
    throw new Error(
      'Another migrator is building the reservation index of invitation batches. Retry after it ends.',
    );
  }
  try {
    const state: IndexState | undefined = await reservationIndexState(client);
    if (state === undefined) {
      throw new Error(
        'Apply the invitation_batch_replays migration before building its reservation index.',
      );
    }
    if (state === 'divergent') {
      throw new Error(
        "The reservation index of invitation_batch_replays differs from the expected definition: (organization_id, expires_at) where state = 'reserved'.",
      );
    }
    if (state === 'invalid') {
      await client.query(
        'drop index concurrently if exists public.invitation_batch_replays_reservation_index',
      );
    }
    if (state !== 'valid') {
      await client.query(`create index concurrently if not exists
          invitation_batch_replays_reservation_index
        on public.invitation_batch_replays using btree (organization_id, expires_at)
        where state = 'reserved'`);
    }
  } finally {
    await client.query('select pg_advisory_unlock(hashtextextended($1, 0))', [MIGRATION_LOCK]);
  }
}

/**
 * Function reservationIndexState
 *
 * @description
 * Reads the catalog entry of the index on `public.invitation_batch_replays`.
 *
 * @param {pg.PoolClient} client - Connection used to read the catalog.
 * @returns {Promise<IndexState | undefined>} Its state, or `undefined` when the table is absent.
 */
async function reservationIndexState(client: pg.PoolClient): Promise<IndexState | undefined> {
  const { rows } = await client.query<{ index_state: IndexState }>(
    `select case
       when index_name.oid is null then 'missing'
       when (
         reservation.indrelid = replays.oid
         and access_method.amname = 'btree'
         and not reservation.indisunique
         and reservation.indnkeyatts = 2 and reservation.indnatts = 2
         and reservation.indoption[0] = 0 and reservation.indoption[1] = 0
         and pg_get_indexdef(reservation.indexrelid, 1, false) = 'organization_id'
         and pg_get_indexdef(reservation.indexrelid, 2, false) = 'expires_at'
         and pg_get_expr(reservation.indpred, reservation.indrelid) = '(state = ''reserved''::text)'
       ) is not true then 'divergent'
       when reservation.indisvalid and reservation.indisready then 'valid'
       else 'invalid'
     end as index_state
     from pg_catalog.pg_class as replays
     left join pg_catalog.pg_class as index_name
       on index_name.relnamespace = replays.relnamespace
       and index_name.relname = 'invitation_batch_replays_reservation_index'
     left join pg_catalog.pg_index as reservation on reservation.indexrelid = index_name.oid
     left join pg_catalog.pg_am as access_method on access_method.oid = index_name.relam
     where replays.oid = to_regclass('public.invitation_batch_replays')`,
  );
  return rows[0]?.index_state;
}
