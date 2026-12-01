import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { AuditLogFilters } from '../../../../../application/models/audit/audit-log-filters.model.js';
import type { Page } from '../../../../../application/models/pagination/page.model.js';
import type { PagePosition } from '../../../../../application/models/pagination/page-position.model.js';
import type { AuditLogRepository } from '../../../../../application/ports/outbound/persistence/audit/audit-log-repository.port.js';
import type { AuditEntryView } from '../../../../../application/projections/audit/audit-entry-view.projection.js';
import { toPage } from '../../mappers/pagination/page.mapper.js';
import { auditEntries } from '../../schemas/audit/audit-entry.schema.js';
import { auditLogStates } from '../../schemas/audit/audit-log-state.schema.js';
import { subscriptionAuditCutovers } from '../../schemas/audit/subscription-audit-cutover.schema.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';

/** A row of a page, with its exact sort key. */
interface AuditEntryRow {
  // #region Properties
  /** `id`. */
  readonly id: string;

  /** `occurred_at` in UTC with its six fractional digits. */
  readonly occurredKey: string;

  /** `category`. */
  readonly category: string;

  /** `action`. */
  readonly action: string;

  /** `actor_type`. */
  readonly actorType: string;

  /** `actor_id`. */
  readonly actorId: string;

  /** `actor_name`. */
  readonly actorName: string | null;

  /** `target_type`. */
  readonly targetType: string | null;

  /** `target_id`. */
  readonly targetId: string | null;

  /** `target_label`. */
  readonly targetLabel: string | null;

  /** `ip_address`. */
  readonly ipAddress: string | null;

  /** `details`, a JSON object. */
  readonly details: unknown;

  /** Whether the actor is a deleted account. */
  readonly actorDeleted: boolean;

  /** Whether the account of a member target is deleted. */
  readonly targetDeleted: boolean;

  /** Whether the previous owner of a transfer is deleted. */
  readonly previousOwnerDeleted: boolean;
  // #endregion
}

/**
 * The stored instant in UTC with its microseconds, the sort key of the cursor: a `Date` keeps
 * milliseconds only, and two entries of one millisecond would otherwise skip or repeat across
 * pages.
 */
const OCCURRED_KEY: SQL<string> = sql<string>`to_char(${auditEntries.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Whether the directory holds an account as deleted, by its id; a probe of its primary key.
 *
 * @param {SQL} userId - The account id, a `uuid`.
 * @returns {SQL<boolean>} The condition.
 */
function deletedAccount(userId: SQL): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${directoryUsers} d where d.user_id = ${userId} and d.deleted)`;
}

/**
 * Whether the actor is an account the directory holds as deleted: its name is then hidden at once,
 * even before the hourly reconciliation clears the stored one (`user.deleted.v1` leaves it to it,
 * as does a deletion applied by a release without the audit log). The nested `case` guards the
 * cast: only a user actor holds an account id.
 */
const ACTOR_DELETED: SQL<boolean> = sql<boolean>`case
  when ${auditEntries.actorType} <> 'user' then false
  else ${deletedAccount(sql`${auditEntries.actorId}::uuid`)}
end`;

/** Whether the account of a member target is deleted, as `ACTOR_DELETED`. */
const TARGET_DELETED: SQL<boolean> = sql<boolean>`case
  when ${auditEntries.targetUserId} is null then false
  else ${deletedAccount(sql`${auditEntries.targetUserId}`)}
end`;

/** Whether the previous owner of a transfer is deleted, as `ACTOR_DELETED`. */
const PREVIOUS_OWNER_DELETED: SQL<boolean> = sql<boolean>`case
  when not ${auditEntries.details} ? 'previousOwnerUserId' then false
  else ${deletedAccount(sql`(${auditEntries.details} ->> 'previousOwnerUserId')::uuid`)}
end`;

/**
 * The instant of an entry as the contract answers it: UTC, to the microsecond, without the
 * trailing zeros of its fraction (`2026-11-07T18:03:00Z`, `2026-11-07T18:03:00.25Z`).
 *
 * @param {string} key - The stored instant with six fractional digits.
 * @returns {string} The instant.
 */
export function toOccurredAt(key: string): string {
  return key.replace(/(\.\d*?)0+Z$/u, '$1Z').replace(/\.Z$/u, 'Z');
}

/**
 * Maps a row to the entry the contract answers.
 *
 * @param {AuditEntryRow} row - The row.
 * @returns {AuditEntryView} The entry.
 */
function toView(row: AuditEntryRow): AuditEntryView {
  const details: Readonly<Record<string, unknown>> =
    typeof row.details === 'object' && row.details !== null && !Array.isArray(row.details)
      ? (row.details as Readonly<Record<string, unknown>>)
      : {};
  return {
    id: row.id,
    occurredAt: toOccurredAt(row.occurredKey),
    category: row.category,
    action: row.action,
    actor: {
      type: row.actorType,
      id: row.actorId,
      name: row.actorDeleted ? null : row.actorName,
      deleted: row.actorDeleted,
    },
    target:
      row.targetType === null
        ? null
        : {
            type: row.targetType,
            id: row.targetId,
            label: row.targetDeleted ? null : row.targetLabel,
            deleted: row.targetDeleted,
          },
    ipAddress: row.ipAddress,
    details: row.previousOwnerDeleted ? { ...details, previousOwnerName: null } : details,
    previousOwnerDeleted: row.previousOwnerDeleted,
  };
}

/**
 * `AuditLogRepository` on the transaction of a unit of work. Pages read the organization index
 * (`organization_id`, `occurred_at`, `id`) backward, or the actor index for the actor filter.
 */
export class DrizzleAuditLogRepository implements AuditLogRepository {
  // #region Constructor
  /** Takes the database of the transaction. */
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /**
   * One page of the kept entries of an organization, newest first.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {object} query - The retention bound, the filters, the position and the page size.
   * @returns {Promise<Page<AuditEntryView>>} The page.
   */
  public async page(
    organizationId: string,
    query: {
      readonly keptSince: Date;
      readonly filters: AuditLogFilters;
      readonly after: PagePosition | null;
      readonly limit: number;
    },
  ): Promise<Page<AuditEntryView>> {
    const { filters, after } = query;
    const rows: AuditEntryRow[] = await this.db
      .select({
        id: auditEntries.id,
        occurredKey: OCCURRED_KEY,
        category: auditEntries.category,
        action: auditEntries.action,
        actorType: auditEntries.actorType,
        actorId: auditEntries.actorId,
        actorName: auditEntries.actorName,
        targetType: auditEntries.targetType,
        targetId: auditEntries.targetId,
        targetLabel: auditEntries.targetLabel,
        ipAddress: auditEntries.ipAddress,
        details: auditEntries.details,
        actorDeleted: ACTOR_DELETED,
        targetDeleted: TARGET_DELETED,
        previousOwnerDeleted: PREVIOUS_OWNER_DELETED,
      })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.organizationId, organizationId),
          gte(auditEntries.occurredAt, query.keptSince),
          filters.categories === null
            ? undefined
            : inArray(auditEntries.category, [...filters.categories]),
          filters.actorId === null ? undefined : eq(auditEntries.actorId, filters.actorId),
          filters.occurredFrom === null
            ? undefined
            : sql`${auditEntries.occurredAt} >= ${filters.occurredFrom}::timestamptz`,
          filters.occurredTo === null
            ? undefined
            : sql`${auditEntries.occurredAt} < ${filters.occurredTo}::timestamptz`,
          after === null
            ? undefined
            : sql`(${auditEntries.occurredAt}, ${auditEntries.id}) < (${after.key}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(auditEntries.occurredAt), desc(auditEntries.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit, toView, (row: AuditEntryRow): PagePosition => ({
      key: row.occurredKey,
      id: row.id,
    }));
  }

  /**
   * Whether an instant precedes the start of the log, compared by the database.
   *
   * @param {string} instant - An ISO 8601 instant.
   * @returns {Promise<boolean>} `true` before the start.
   * @throws {Error} When the migration that writes the state did not run.
   */
  public async precedesStart(instant: string): Promise<boolean> {
    const rows: { readonly before: boolean }[] = await this.db
      .select({ before: sql<boolean>`${instant}::timestamptz < ${auditLogStates.startedAt}` })
      .from(auditLogStates)
      .limit(1);
    const row: { readonly before: boolean } | undefined = rows[0];
    if (row === undefined) {
      throw new Error('The audit log has no state: migration 0016 did not run.');
    }
    return row.before;
  }

  /**
   * Takes the transaction advisory lock of the subscription entries of an organization.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<void>} Resolves once held.
   */
  public async lockSubscriptionEntries(organizationId: string): Promise<void> {
    await this.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('organization-subscription-audit:' || ${organizationId}::uuid::text, 0))`,
    );
  }

  /**
   * The cutover point of an organization, or `null` before its first v2 event.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<number | null>} The cutover point.
   */
  public async subscriptionCutover(organizationId: string): Promise<number | null> {
    const rows: { readonly entitlementVersion: number }[] = await this.db
      .select({ entitlementVersion: subscriptionAuditCutovers.entitlementVersion })
      .from(subscriptionAuditCutovers)
      .where(eq(subscriptionAuditCutovers.organizationId, organizationId))
      .limit(1);
    return rows[0]?.entitlementVersion ?? null;
  }

  /**
   * Keeps the cutover point of an organization unless it has one (`on conflict do nothing`).
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {number} entitlementVersion - The entitlement version of the v2 event.
   * @returns {Promise<void>} Resolves once kept, or found kept.
   */
  public async startSubscriptionCutover(
    organizationId: string,
    entitlementVersion: number,
  ): Promise<void> {
    await this.db
      .insert(subscriptionAuditCutovers)
      .values({ organizationId, entitlementVersion })
      .onConflictDoNothing();
  }

  /**
   * Whether a `subscription.changed` entry carries the entitlement version and the plan, read
   * through the category index of the organization (its billing entries).
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {number} entitlementVersion - The entitlement version.
   * @param {string} plan - The plan.
   * @returns {Promise<boolean>} `true` when one does.
   */
  public async hasSubscriptionChange(
    organizationId: string,
    entitlementVersion: number,
    plan: string,
  ): Promise<boolean> {
    const rows: { readonly id: string }[] = await this.db
      .select({ id: auditEntries.id })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.organizationId, organizationId),
          eq(auditEntries.category, 'billing'),
          eq(auditEntries.action, 'subscription.changed'),
          eq(auditEntries.subscriptionEntitlementVersion, entitlementVersion),
          sql`${auditEntries.details} ->> 'plan' = ${plan}`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Whether a `subscription.changed` entry without entitlement version carries the plan within
   * the window around the instant, a range of the category index of the organization.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {string} plan - The plan.
   * @param {string} occurredAt - The instant, as the event carries it.
   * @param {number} windowSeconds - The half-width of the window.
   * @returns {Promise<boolean>} `true` when one does.
   */
  public async hasUnversionedSubscriptionChange(
    organizationId: string,
    plan: string,
    occurredAt: string,
    windowSeconds: number,
  ): Promise<boolean> {
    const rows: { readonly id: string }[] = await this.db
      .select({ id: auditEntries.id })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.organizationId, organizationId),
          eq(auditEntries.category, 'billing'),
          sql`${auditEntries.occurredAt} between ${occurredAt}::timestamptz - make_interval(secs => ${windowSeconds}) and ${occurredAt}::timestamptz + make_interval(secs => ${windowSeconds})`,
          eq(auditEntries.action, 'subscription.changed'),
          sql`${auditEntries.subscriptionEntitlementVersion} is null`,
          sql`${auditEntries.details} ->> 'plan' = ${plan}`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }
  // #endregion
}
