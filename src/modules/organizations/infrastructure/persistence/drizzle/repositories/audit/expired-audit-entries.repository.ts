import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { eq, sql } from 'drizzle-orm';

import type { AuditRetentionRule } from '../../../../../application/models/audit/audit-retention-rule.model.js';
import type { ExpiredAuditEntries } from '../../../../../application/ports/outbound/persistence/audit/expired-audit-entries.port.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { organizationSeatEntitlements } from '../../schemas/billing/organization-seat-entitlement.schema.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';
import { seatAdmissionLock } from '../../transactions/billing/seat-admission-lock.transaction.js';

/**
 * `ExpiredAuditEntries` in system transactions, the bounded exception of the maintenance of the
 * audit log, one statement or one locked step each:
 *
 * - the due organizations are every organization, the Billing projection joined for its plan (the
 *   longest retention without one), each probing its oldest entry on
 *   `audit_entries_organization_occurred_index`: one index probe per organization, and every
 *   organization that holds an entry is found (`audit_entries.organization_id` references it);
 * - a deletion takes the seat admission lock of its organization, reads the plan again under it and
 *   deletes the oldest expired entries by primary key, chosen once in a materialized CTE, since a
 *   `limit` inside an `in (subquery)` may be evaluated again by a semi-join;
 * - the forgetting walks the deleted entries of the directory and probes, for each, the three
 *   partial indexes of the entries that still carry a name.
 */
export class DrizzleExpiredAuditEntries implements ExpiredAuditEntries {
  // #region Constructor
  /** Takes the system runner of the kit. */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * The organizations with an entry older than their retention.
   *
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most organizations to answer.
   * @returns {Promise<readonly string[]>} Their ids, in order.
   */
  public listDueOrganizations(rule: AuditRetentionRule, limit: number): Promise<readonly string[]> {
    return this.system.run(
      async ({ db }) => {
        const result = await db.execute<{ id: string }>(sql`
          select o.id
          from ${organizations} o
          left join ${organizationSeatEntitlements} s on s.organization_id = o.id
          where exists (
            select 1 from ${auditEntries} e
            where e.organization_id = o.id
              and e.occurred_at < statement_timestamp() - make_interval(days => case
                when s.plan is null then ${rule.unconfirmedDays}::int
                when s.plan = ${rule.extendedPlan} then ${rule.extendedDays}::int
                else ${rule.standardDays}::int
              end)
          )
          order by o.id
          limit ${limit}`);
        return result.rows.map((row: { id: string }): string => row.id);
      },
      { readOnly: true },
    );
  }

  /**
   * Deletes the oldest expired entries of one organization under its seat admission lock.
   *
   * @param {string} organizationId - The organization.
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  public deleteExpiredOf(
    organizationId: string,
    rule: AuditRetentionRule,
    limit: number,
  ): Promise<number> {
    return this.system.run(async ({ db }) => {
      await db.execute(seatAdmissionLock(organizationId));
      const entitlements: { readonly plan: string }[] = await db
        .select({ plan: organizationSeatEntitlements.plan })
        .from(organizationSeatEntitlements)
        .where(eq(organizationSeatEntitlements.organizationId, organizationId))
        .limit(1);
      const plan: string | undefined = entitlements[0]?.plan;
      const days: number =
        plan === undefined
          ? rule.unconfirmedDays
          : plan === rule.extendedPlan
            ? rule.extendedDays
            : rule.standardDays;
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
