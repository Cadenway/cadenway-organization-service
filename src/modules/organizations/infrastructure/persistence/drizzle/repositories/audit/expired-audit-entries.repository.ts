import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { eq, sql } from 'drizzle-orm';

import type { AppliedPlan } from '../../../../../application/models/audit/applied-plan.model.js';
import type { DueOrganization } from '../../../../../application/models/audit/due-organization.model.js';
import type { ErasureStep } from '../../../../../application/models/audit/erasure-step.model.js';
import type { PurgeWindow } from '../../../../../application/models/audit/purge-window.model.js';
import type { ExpiredAuditEntries } from '../../../../../application/ports/outbound/persistence/audit/expired-audit-entries.port.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { auditLogStates } from '../../schemas/audit/audit-log-state.schema.js';
import { organizationSeatEntitlements } from '../../schemas/billing/organization-seat-entitlement.schema.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';
import { seatAdmissionLock } from '../../transactions/billing/seat-admission-lock.transaction.js';

/** The most directory entries one transaction of the erasure examines. */
const ERASURE_DIRECTORY_WINDOW: number = 1_000;

/**
 * `ExpiredAuditEntries` in system transactions, the bounded exception of the maintenance of the
 * audit log:
 *
 * - a window of at most `limit` organizations after the cursor of the purge is examined, the Billing
 *   projection joined for the applied plan, each probing its entries on
 *   `audit_entries_organization_occurred_index`: three index probes per organization, and every
 *   organization that holds an entry is reached in turn (`audit_entries.organization_id`
 *   references it);
 * - a deletion deletes the oldest entries before the given start of a retention by primary key,
 *   chosen once in a materialized CTE, since a `limit` inside an `in (subquery)` may be evaluated
 *   again by a semi-join; one that depends on the applied plan first takes the seat admission lock
 *   and reads the plan again under it, its `bigint` version compared in decimal, exactly;
 * - the erasure reads a window of at most 1,000 directory entries after its cursor (the primary key
 *   in order), probes, for each deleted one, the three partial indexes of the entries that still
 *   carry a name, and counts the candidates it selected apart from the rows it updated.
 */
export class DrizzleExpiredAuditEntries implements ExpiredAuditEntries {
  // #region Constructor
  /** Takes the system runner of the kit. */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * Examines a window of organizations after a position.
   *
   * @param {string | null} after - The organization to start after, or `null`.
   * @param {object} cutoffs - The start of the shortest and of the longest retention.
   * @param {number} limit - The most organizations to examine.
   * @returns {Promise<PurgeWindow>} The organizations with work, in id order, and the window's end.
   */
  public listDueOrganizations(
    after: string | null,
    cutoffs: { readonly shortestBefore: Date; readonly longestBefore: Date },
    limit: number,
  ): Promise<PurgeWindow> {
    return this.system.run(
      async ({ db }) => {
        const shortest = sql`${cutoffs.shortestBefore.toISOString()}::timestamptz`;
        const longest = sql`${cutoffs.longestBefore.toISOString()}::timestamptz`;
        const result = await db.execute<{
          id: string;
          plan: string | null;
          version: string | null;
          due: boolean;
          needs_plan: boolean;
          past_longest: boolean;
        }>(sql`
          with examined as materialized (
            select o.id from ${organizations} o
            where ${after}::uuid is null or o.id > ${after}::uuid
            order by o.id
            limit ${limit}
          )
          -- The version is a bigint: read in decimal, exact whatever its size.
          select x.id, s.plan, s.version::text as version,
            exists (
              select 1 from ${auditEntries} e
              where e.organization_id = x.id and e.occurred_at < ${shortest}
            ) as due,
            exists (
              select 1 from ${auditEntries} e
              where e.organization_id = x.id and e.occurred_at >= ${longest}
                and e.occurred_at < ${shortest}
            ) as needs_plan,
            exists (
              select 1 from ${auditEntries} e
              where e.organization_id = x.id and e.occurred_at < ${longest}
            ) as past_longest
          from examined x
          left join ${organizationSeatEntitlements} s on s.organization_id = x.id
          order by x.id`);
        const rows = result.rows;
        return {
          due: rows
            .filter((row) => row.due)
            .map((row): DueOrganization => ({
              organizationId: row.id,
              applied: { plan: row.plan ?? 'free', version: row.version ?? '0' },
              needsPlan: row.needs_plan,
              pastLongest: row.past_longest,
            })),
          lastExamined: rows.at(-1)?.id ?? null,
          reachedEnd: rows.length < limit,
        };
      },
      { readOnly: true },
    );
  }

  /**
   * Where the next run of the purge starts.
   *
   * @returns {Promise<string | null>} The organization to start after, or `null`.
   */
  public purgeCursor(): Promise<string | null> {
    return this.system.run(
      async ({ db }) => {
        const rows: { readonly after: string | null }[] = await db
          .select({ after: auditLogStates.purgeAfterOrganizationId })
          .from(auditLogStates)
          .limit(1);
        return rows[0]?.after ?? null;
      },
      { readOnly: true },
    );
  }

  /**
   * Records where the next run of the purge starts.
   *
   * @param {string | null} after - The organization handled last, or `null`.
   * @returns {Promise<void>} Resolves once committed.
   */
  public async savePurgeCursor(after: string | null): Promise<void> {
    await this.system.run(async ({ db }) => {
      await db.update(auditLogStates).set({ purgeAfterOrganizationId: after });
    });
  }

  /**
   * Deletes the oldest entries of one organization past a retention, under the seat admission lock
   * and while the applied plan is the given one when one is given.
   *
   * @param {string} organizationId - The organization.
   * @param {Date} before - The start of the retention: older entries are deleted.
   * @param {number} limit - The most entries to delete.
   * @param {AppliedPlan | null} whileApplied - The applied plan the deletion depends on, or `null`.
   * @returns {Promise<number | null>} How many were deleted, or `null` when the plan changed.
   */
  public deleteOlderThan(
    organizationId: string,
    before: Date,
    limit: number,
    whileApplied: AppliedPlan | null,
  ): Promise<number | null> {
    return this.system.run(async ({ db }) => {
      if (whileApplied !== null) {
        await db.execute(seatAdmissionLock(organizationId));
        const rows: { readonly plan: string; readonly version: string }[] = await db
          .select({
            plan: organizationSeatEntitlements.plan,
            version: sql<string>`${organizationSeatEntitlements.version}::text`,
          })
          .from(organizationSeatEntitlements)
          .where(eq(organizationSeatEntitlements.organizationId, organizationId))
          .limit(1);
        const applied: AppliedPlan = rows[0] ?? { plan: 'free', version: '0' };
        if (applied.plan !== whileApplied.plan || applied.version !== whileApplied.version) {
          return null;
        }
      }
      const result = await db.execute(sql`
        with due as materialized (
          select id from ${auditEntries}
          where organization_id = ${organizationId}
            and occurred_at < ${before.toISOString()}::timestamptz
          order by occurred_at, id
          limit ${limit}
        )
        delete from ${auditEntries} where id in (select id from due)`);
      return result.rowCount ?? 0;
    });
  }

  /**
   * Clears the names deleted accounts of one window of the directory still carry in the log, at
   * most `limit` distinct entries, and moves the cursor of the erasure past the window once it
   * selected fewer candidates than `limit`: then none is left, even when a concurrent purge deleted
   * some of them before the update reached them.
   *
   * @param {number} limit - The most entries to change.
   * @returns {Promise<ErasureStep>} What changed and whether the window reached the end.
   */
  public forgetDeletedAccounts(limit: number): Promise<ErasureStep> {
    return this.system.run(async ({ db }) => {
      const states: { readonly after: string | null }[] = await db
        .select({ after: auditLogStates.forgetAfterUserId })
        .from(auditLogStates)
        .limit(1)
        .for('update');
      const after: string | null = states[0]?.after ?? null;
      const window = await db.execute<{ user_id: string; deleted: boolean }>(sql`
        select user_id, deleted from ${directoryUsers}
        where ${after}::uuid is null or user_id > ${after}::uuid
        order by user_id
        limit ${ERASURE_DIRECTORY_WINDOW}`);
      const deleted: string[] = window.rows.filter((row) => row.deleted).map((row) => row.user_id);
      let selected: number = 0;
      let changed: number = 0;
      if (deleted.length > 0) {
        const result = await db.execute<{ selected: number; changed: number }>(sql`
          with named as materialized (
            -- An entry may name two deleted accounts: each counts once toward the batch.
            select distinct named.id
            from unnest(${`{${deleted.join(',')}}`}::uuid[]) as d(user_id)
            cross join lateral (
              (select e.id from ${auditEntries} e
                where e.actor_type = 'user' and e.actor_id = d.user_id::text
                  and e.actor_name is not null
                limit ${limit})
              union
              (select e.id from ${auditEntries} e
                where e.target_user_id = d.user_id and e.target_label is not null
                limit ${limit})
              union
              (select e.id from ${auditEntries} e
                where e.details ->> 'previousOwnerUserId' = d.user_id::text
                  and e.details ->> 'previousOwnerName' is not null
                limit ${limit})
            ) named
            order by named.id
            limit ${limit}
          ),
          changed as (
            update ${auditEntries} e set
              actor_name = case
                when e.actor_type <> 'user' then e.actor_name
                when exists (
                  select 1 from ${directoryUsers} d where d.user_id = e.actor_id::uuid and d.deleted
                ) then null
                else e.actor_name
              end,
              target_label = case
                when exists (
                  select 1 from ${directoryUsers} d where d.user_id = e.target_user_id and d.deleted
                ) then null
                else e.target_label
              end,
              details = case
                when not e.details ? 'previousOwnerUserId' then e.details
                when exists (
                  select 1 from ${directoryUsers} d
                  where d.user_id = (e.details ->> 'previousOwnerUserId')::uuid and d.deleted
                ) then jsonb_set(e.details, '{previousOwnerName}', 'null'::jsonb)
                else e.details
              end
            from named
            where e.id = named.id
            returning e.id
          )
          select (select count(*)::int from named) as selected,
            (select count(*)::int from changed) as changed`);
        selected = result.rows[0]?.selected ?? 0;
        changed = result.rows[0]?.changed ?? 0;
      }
      const wrapped: boolean = window.rows.length < ERASURE_DIRECTORY_WINDOW;
      if (selected < limit) {
        // The window had fewer named entries than a batch, all of them now cleared or deleted by a
        // concurrent purge: the next transaction reads the next window. A full selection keeps the
        // cursor, whatever the update changed, since entries past the limit may still carry a name.
        await db
          .update(auditLogStates)
          .set({ forgetAfterUserId: wrapped ? null : (window.rows.at(-1)?.user_id ?? null) });
      }
      return { changed, wrapped: wrapped && selected < limit };
    });
  }
  // #endregion
}
