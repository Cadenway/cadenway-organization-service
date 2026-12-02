import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { asc, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { DeletedOrganizationPage } from '../../../../../application/models/organization-deletions/deleted-organization-page.model.js';
import type { DeletedOrganizationPosition } from '../../../../../application/models/organization-deletions/deleted-organization-position.model.js';
import type { DeletedOrganizationRepository } from '../../../../../application/ports/outbound/persistence/organization-deletions/deleted-organization-repository.port.js';
import type { DeletedOrganizationView } from '../../../../../application/projections/organization-deletions/deleted-organization-view.projection.js';
import { deletedOrganizations } from '../../schemas/organization-deletions/deleted-organization.schema.js';
import { organizationErasures } from '../../schemas/organization-deletions/organization-erasure.schema.js';

/**
 * Constant ERASED_TABLES
 *
 * @description
 * The tables that hold rows of an organization, in the order the erasure empties them: every
 * table before the ones its foreign keys reference (the transfers before the memberships, the
 * invitation emails before the invitations, everything before the organization, last). The
 * outbox is never erased: its `organization.deleted.v1` must still leave. Each read is scoped to
 * the organization by an index whose first column is `organization_id`: the invitations in two
 * passes, the pending ones by `invitations_organization_pending_index`, the others by
 * `invitations_organization_answered_index`, so no batch scans the rows of other organizations.
 * `event_versions` of the kit has none; it holds a few rows per organization and consumer.
 *
 * @type {readonly { readonly table: string; readonly only?: SQL }[]}
 */
const ERASED_TABLES: readonly { readonly table: string; readonly only?: SQL }[] = [
  { table: 'audit_entries' },
  { table: 'request_replays' },
  { table: 'ownership_transfers' },
  { table: 'invitation_emails' },
  { table: 'invitations', only: sql`status = 'pending'` },
  { table: 'invitations', only: sql`status <> 'pending'` },
  { table: 'invitation_batch_replays' },
  { table: 'invitation_links' },
  { table: 'organization_logo_reservations' },
  { table: 'organization_seat_entitlements' },
  { table: 'members' },
  { table: 'organization_deletions' },
  { table: 'idempotency_keys' },
  { table: 'event_versions' },
];

/**
 * Class DrizzleDeletedOrganizationRepository
 *
 * @description
 * `DeletedOrganizationRepository` on `deleted_organizations` and `organization_erasures`, in a
 * system transaction: the erasure deletes the rows of an organization from every table of the
 * module, which row-level security only lets a system transaction reach across them.
 */
export class DrizzleDeletedOrganizationRepository implements DeletedOrganizationRepository {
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
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /**
   * Method record
   *
   * @description
   * Inserts the tombstone and the erasure work of the organization, and drops its logo upload
   * reservations, so the expiry of a pending one emits no event after `organization.deleted.v1`.
   *
   * @param {DeletedOrganizationView} tombstone - The tombstone.
   * @param {string} deletionId - The deletion carried out.
   * @returns {Promise<void>} Resolves once written.
   */
  public async record(tombstone: DeletedOrganizationView, deletionId: string): Promise<void> {
    await this.db.insert(deletedOrganizations).values({
      organizationId: tombstone.organizationId,
      deletionId,
      deletionSequence: tombstone.deletionSequence,
      deletedAt: tombstone.deletedAt,
      ownerUserId: tombstone.ownerUserId.toLowerCase(),
      name: tombstone.name,
    });
    await this.db.insert(organizationErasures).values({ organizationId: tombstone.organizationId });
    // Its pending logo uploads end with it, without an event: none may follow its last one.
    await this.db.execute(
      sql`delete from organization_logo_reservations where organization_id = ${tombstone.organizationId}::uuid`,
    );
  }

  /**
   * Method wasDeleted
   *
   * @description
   * Looks the tombstone up by its primary key; the table has no policy, so a tenant transaction
   * reads it too.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} `true` once deleted for good.
   */
  public async wasDeleted(organizationId: string): Promise<boolean> {
    const rows: { organizationId: string }[] = await this.db
      .select({ organizationId: deletedOrganizations.organizationId })
      .from(deletedOrganizations)
      .where(eq(deletedOrganizations.organizationId, organizationId))
      .limit(1);
    return rows.length > 0;
  }

  /**
   * Method list
   *
   * @description
   * Reads at most `limit` tombstones after a position, by `deleted_organizations_deleted_index`,
   * and one more to tell whether a page follows.
   *
   * @param {DeletedOrganizationPosition | null} after - The last returned tombstone, or `null`.
   * @param {number} limit - Page size.
   * @returns {Promise<DeletedOrganizationPage>} The page.
   */
  public async list(
    after: DeletedOrganizationPosition | null,
    limit: number,
  ): Promise<DeletedOrganizationPage> {
    const rows: DeletedOrganizationView[] = await this.db
      .select({
        organizationId: deletedOrganizations.organizationId,
        deletionSequence: deletedOrganizations.deletionSequence,
        deletedAt: deletedOrganizations.deletedAt,
        ownerUserId: deletedOrganizations.ownerUserId,
        name: deletedOrganizations.name,
      })
      .from(deletedOrganizations)
      .where(
        after === null
          ? undefined
          : sql`(${deletedOrganizations.deletedAt}, ${deletedOrganizations.organizationId}) > (${after.deletedAt.toISOString()}::timestamptz, ${after.organizationId}::uuid)`,
      )
      .orderBy(asc(deletedOrganizations.deletedAt), asc(deletedOrganizations.organizationId))
      .limit(limit + 1);
    const items: DeletedOrganizationView[] = rows.slice(0, limit);
    const last: DeletedOrganizationView | undefined = items.at(-1);
    return {
      items,
      next:
        rows.length > limit && last !== undefined
          ? { deletedAt: last.deletedAt, organizationId: last.organizationId }
          : null,
    };
  }

  /**
   * Method claimErasure
   *
   * @description
   * Takes the lease of the oldest unfinished erasure whose lease is free or lapsed, skipping a row
   * another run locks, and counts the attempt.
   *
   * @param {number} leaseSeconds - How long the lease lasts.
   * @returns {Promise<string | null>} The organization to erase, or `null`.
   */
  public async claimErasure(leaseSeconds: number): Promise<string | null> {
    const result = await this.db.execute<{ organization_id: string }>(sql`
      update organization_erasures
      set claimed_until = clock_timestamp() + make_interval(secs => ${leaseSeconds}),
          attempts = attempts + 1
      where organization_id = (
        select organization_id
        from organization_erasures
        where completed_at is null
          and (claimed_until is null or claimed_until < clock_timestamp())
        order by recorded_at, organization_id
        limit 1
        for update skip locked
      )
      returning organization_id`);
    return result.rows[0]?.organization_id ?? null;
  }

  /**
   * Method eraseBatch
   *
   * @description
   * Deletes at most `limit` rows of the organization from the first table of `ERASED_TABLES` that
   * still holds some, else the organization itself, which frees its address.
   *
   * @param {string} organizationId - The organization deleted for good.
   * @param {number} limit - The most rows to delete.
   * @returns {Promise<number>} How many rows it deleted; `0` once nothing is left.
   */
  public async eraseBatch(organizationId: string, limit: number): Promise<number> {
    for (const { table, only } of ERASED_TABLES) {
      const result = await this.db.execute(sql`
        delete from ${sql.identifier(table)}
        where ctid in (
          select ctid from ${sql.identifier(table)}
          where organization_id = ${organizationId}::uuid${only === undefined ? sql`` : sql` and ${only}`}
          limit ${limit}
        )`);
      const count: number = result.rowCount ?? 0;
      if (count > 0) {
        return count;
      }
    }
    const result = await this.db.execute(
      sql`delete from organizations where id = ${organizationId}::uuid and lifecycle = 'deleted'`,
    );
    return result.rowCount ?? 0;
  }

  /**
   * Method completeErasure
   *
   * @description
   * Marks the erasure done and frees its lease.
   *
   * @param {string} organizationId - The erased organization.
   * @returns {Promise<void>} Resolves once written.
   */
  public async completeErasure(organizationId: string): Promise<void> {
    await this.db.execute(sql`
      update organization_erasures
      set completed_at = clock_timestamp(), claimed_until = null
      where organization_id = ${organizationId}::uuid`);
  }
  // #endregion
}
