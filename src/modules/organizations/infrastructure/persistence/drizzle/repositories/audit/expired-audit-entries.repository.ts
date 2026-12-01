import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import type { AuditRetentionRule } from '../../../../../application/models/audit/audit-retention-rule.model.js';
import type { ExpiredAuditEntries } from '../../../../../application/ports/outbound/persistence/audit/expired-audit-entries.port.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { organizationSeatEntitlements } from '../../schemas/billing/organization-seat-entitlement.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * `ExpiredAuditEntries` in system transactions, the bounded exception of the purge: each call is
 * one transaction and one statement. The statement walks the organizations, reads the plan of each
 * from the Billing projection (`organization_seat_entitlements`, Free without a row) and probes its
 * oldest entries on `audit_entries_organization_occurred_index`, so the cost of an organization
 * whose entries are all kept is one index probe, whatever their number; then it deletes the
 * chosen entries by primary key. The candidates are chosen once in a materialized CTE, since a
 * `limit` inside an `in (subquery)` may be evaluated again by a semi-join.
 */
export class DrizzleExpiredAuditEntries implements ExpiredAuditEntries {
  // #region Constructor
  /** Takes the system runner of the kit. */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * Deletes at most `limit` entries older than the retention of their organization's plan, the
   * oldest of each organization first.
   *
   * @param {AuditRetentionRule} rule - The retention of the plans.
   * @param {number} limit - The most entries to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  public deleteBatch(rule: AuditRetentionRule, limit: number): Promise<number> {
    return this.system.run(async ({ db }) => {
      const result = await db.execute(sql`
        with due as materialized (
          select expired.id
          from ${organizations} o
          left join ${organizationSeatEntitlements} s on s.organization_id = o.id
          cross join lateral (
            select e.id
            from ${auditEntries} e
            where e.organization_id = o.id
              and e.occurred_at < statement_timestamp() - make_interval(days => case
                when s.plan = ${rule.extendedPlan} then ${rule.extendedDays}::int
                else ${rule.standardDays}::int
              end)
            order by e.occurred_at, e.id
            limit ${limit}
          ) expired
          limit ${limit}
        )
        delete from ${auditEntries} where id in (select id from due)`);
      return result.rowCount ?? 0;
    });
  }
  // #endregion
}
