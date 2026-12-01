import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import type { DueOrganization } from '../../../../../application/models/audit/due-organization.model.js';
import type { ExpiredAuditEntries } from '../../../../../application/ports/outbound/persistence/audit/expired-audit-entries.port.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { auditLogStates } from '../../schemas/audit/audit-log-state.schema.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * `ExpiredAuditEntries` in system transactions, the bounded exception of the maintenance of the
 * audit log, one statement each:
 *
 * - the due organizations are the organizations after the cursor of the purge, each probing its
 *   oldest entry, and the range between the two retentions, on
 *   `audit_entries_organization_occurred_index`: two index probes per organization, and every
 *   organization that holds an entry is found (`audit_entries.organization_id` references it);
 * - a deletion deletes the oldest entries past the given retention by primary key, chosen once in a
 *   materialized CTE, since a `limit` inside an `in (subquery)` may be evaluated again by a
 *   semi-join;
 * - the forgetting walks the deleted entries of the directory and probes, for each, the three
 *   partial indexes of the entries that still carry a name.
 *
 * No plan is read here: the purge asks Billing (`BillingEntitlements`).
 */
export class DrizzleExpiredAuditEntries implements ExpiredAuditEntries {
  // #region Constructor
  /** Takes the system runner of the kit. */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * The organizations after a position that hold an entry past the shortest retention.
   *
   * @param {string | null} after - The organization to start after, or `null`.
   * @param {object} retention - The shortest and the longest retention, in days.
   * @param {number} limit - The most organizations to answer.
   * @returns {Promise<readonly DueOrganization[]>} The organizations, in id order.
   */
  public listDueOrganizations(
    after: string | null,
    retention: { readonly shortestDays: number; readonly longestDays: number },
    limit: number,
  ): Promise<readonly DueOrganization[]> {
    return this.system.run(
      async ({ db }) => {
        const shortest = sql`statement_timestamp() - make_interval(days => ${retention.shortestDays}::int)`;
        const longest = sql`statement_timestamp() - make_interval(days => ${retention.longestDays}::int)`;
        const result = await db.execute<{ id: string; needs_plan: boolean }>(sql`
          select o.id,
            exists (
              select 1 from ${auditEntries} e
              where e.organization_id = o.id and e.occurred_at >= ${longest}
                and e.occurred_at < ${shortest}
            ) as needs_plan
          from ${organizations} o
          where (${after}::uuid is null or o.id > ${after}::uuid)
            and exists (
              select 1 from ${auditEntries} e
              where e.organization_id = o.id and e.occurred_at < ${shortest}
            )
          order by o.id
          limit ${limit}`);
        return result.rows.map((row: { id: string; needs_plan: boolean }): DueOrganization => ({
          organizationId: row.id,
          needsPlan: row.needs_plan,
        }));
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
   * Deletes the oldest entries of one organization past a retention.
   *
   * @param {string} organizationId - The organization.
   * @param {number} days - The retention, in days.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  public deleteOlderThan(organizationId: string, days: number, limit: number): Promise<number> {
    return this.system.run(async ({ db }) => {
      const result = await db.execute(sql`
        with due as materialized (
          select id from ${auditEntries}
          where organization_id = ${organizationId}
            and occurred_at < statement_timestamp() - make_interval(days => ${days}::int)
          order by occurred_at, id
          limit ${limit}
        )
        delete from ${auditEntries} where id in (select id from due)`);
      return result.rowCount ?? 0;
    });
  }

  /**
   * Clears the names that deleted accounts still carry in the log.
   *
   * @param {number} limit - The most entries to change.
   * @returns {Promise<number>} How many changed.
   */
  public forgetDeletedAccounts(limit: number): Promise<number> {
    return this.system.run(async ({ db }) => {
      const result = await db.execute(sql`
        with named as materialized (
          select named.id
          from ${directoryUsers} d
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
          where d.deleted
          limit ${limit}
        )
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
        where e.id = named.id`);
      return result.rowCount ?? 0;
    });
  }
  // #endregion
}
