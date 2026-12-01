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
  // #endregion
}

/**
 * The stored instant in UTC with its microseconds, the sort key of the cursor: a `Date` keeps
 * milliseconds only, and two entries of one millisecond would otherwise skip or repeat across
 * pages.
 */
const OCCURRED_KEY: SQL<string> = sql<string>`to_char(${auditEntries.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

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
  return {
    id: row.id,
    occurredAt: toOccurredAt(row.occurredKey),
    category: row.category,
    action: row.action,
    actor: { type: row.actorType, id: row.actorId, name: row.actorName },
    target:
      row.targetType === null
        ? null
        : { type: row.targetType, id: row.targetId, label: row.targetLabel },
    ipAddress: row.ipAddress,
    details:
      typeof row.details === 'object' && row.details !== null && !Array.isArray(row.details)
        ? (row.details as Readonly<Record<string, unknown>>)
        : {},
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
   * Clears the name of a deleted account from the entries of every organization, in one
   * statement over the three partial indexes that find them; the ids stay.
   *
   * @param {string} userId - The deleted account.
   * @returns {Promise<number>} How many entries changed.
   */
  public async forgetAccount(userId: string): Promise<number> {
    const rows: { readonly id: string }[] = await this.db
      .update(auditEntries)
      .set({
        actorName: sql`case when ${auditEntries.actorType} = 'user' and ${auditEntries.actorId} = ${userId} then null else ${auditEntries.actorName} end`,
        targetLabel: sql`case when ${auditEntries.targetUserId} = ${userId}::uuid then null else ${auditEntries.targetLabel} end`,
        details: sql`case when ${auditEntries.details} ->> 'previousOwnerUserId' = ${userId} then jsonb_set(${auditEntries.details}, '{previousOwnerName}', 'null'::jsonb) else ${auditEntries.details} end`,
      })
      .where(
        sql`((${auditEntries.actorType} = 'user' and ${auditEntries.actorId} = ${userId} and ${auditEntries.actorName} is not null)
          or (${auditEntries.targetUserId} = ${userId}::uuid and ${auditEntries.targetLabel} is not null)
          or (${auditEntries.details} ? 'previousOwnerUserId' and ${auditEntries.details} ->> 'previousOwnerUserId' = ${userId} and ${auditEntries.details} ->> 'previousOwnerName' is not null))`,
      )
      .returning({ id: auditEntries.id });
    return rows.length;
  }
  // #endregion
}
