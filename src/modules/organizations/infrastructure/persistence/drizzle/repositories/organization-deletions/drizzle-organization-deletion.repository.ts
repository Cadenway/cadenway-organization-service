import type { OrganizationDeletionStateModel } from '../../../../../application/models/organization-deletions/organization-deletion-state.model.js';
import type { OrganizationDeletionStatesModel } from '../../../../../application/models/organization-deletions/organization-deletion-states.model.js';
import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, asc, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm';

import type { Page } from '../../../../../application/models/pagination/page.model.js';
import type { PagePosition } from '../../../../../application/models/pagination/page-position.model.js';
import type { OrganizationDeletionRepository } from '../../../../../application/ports/outbound/persistence/organization-deletions/organization-deletion-repository.port.js';
import type { PendingOrganizationDeletionView } from '../../../../../application/projections/organization-deletions/pending-organization-deletion-view.projection.js';
import type { OwnedOrganizationDeletionView } from '../../../../../application/projections/organization-deletions/owned-organization-deletion-view.projection.js';
import { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OrganizationDeletionDraft } from '../../../../../domain/value-objects/organization-deletions/organization-deletion-draft.value-object.js';
import type { OrganizationDeletionState } from '../../../../../domain/value-objects/organization-deletions/organization-deletion-state.value-object.js';
import { lifecycleLockKey } from '../../mappers/organizations/organization-lifecycle.mapper.js';
import { toPage } from '../../mappers/pagination/page.mapper.js';
import { organizationDeletions } from '../../schemas/organization-deletions/organization-deletion.schema.js';
import { deletedOrganizations } from '../../schemas/organization-deletions/deleted-organization.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * Type OrganizationDeletionRow
 *
 * @description
 * A row of `organization_deletions`.
 *
 * @type {typeof organizationDeletions.$inferSelect}
 */
type OrganizationDeletionRow = typeof organizationDeletions.$inferSelect;

/**
 * Function toDeletion
 *
 * @description
 * Maps a row to the deletion it stores.
 *
 * @param {OrganizationDeletionRow} row - The row.
 * @returns {OrganizationDeletion} The deletion.
 */
function toDeletion(row: OrganizationDeletionRow): OrganizationDeletion {
  const state: OrganizationDeletionState = {
    id: row.id,
    organizationId: row.organizationId,
    ownerUserId: row.ownerUserId,
    status: row.status,
    scheduledAt: row.scheduledAt,
    deleteAt: row.deleteAt,
    endedAt: row.endedAt,
  };
  return OrganizationDeletion.restore(state);
}

/**
 * Class DrizzleOrganizationDeletionRepository
 *
 * @description
 * `OrganizationDeletionRepository` on `organization_deletions`, in the transaction of its unit of
 * work. The pending deletion of an organization is read by its partial unique index; the owner's
 * list by `organization_deletions_owner_pending_index`; the due ones by
 * `organization_deletions_due_index`.
 */
export class DrizzleOrganizationDeletionRepository implements OrganizationDeletionRepository {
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
   * Method lockTransitions
   *
   * @description
   * Takes the transaction advisory lock of the lifecycle exclusive (`lifecycleLockKey`).
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<void>} Resolves once the lock is held.
   */
  public async lockTransitions(organizationId: string): Promise<void> {
    await this.db.execute(sql`select pg_advisory_xact_lock(${lifecycleLockKey(organizationId)})`);
  }

  /**
   * Method tryLockTransitions
   *
   * @description
   * Tries the exclusive lifecycle lock once (`pg_try_advisory_xact_lock`).
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} Whether the lock is held.
   */
  public async tryLockTransitions(organizationId: string): Promise<boolean> {
    const result = await this.db.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${lifecycleLockKey(organizationId)}) as locked`,
    );
    return result.rows[0]?.locked === true;
  }

  /**
   * Method insert
   *
   * @description
   * Inserts a pending deletion and reads back the id PostgreSQL assigned.
   *
   * @param {OrganizationDeletionDraft} draft - The deletion to store.
   * @returns {Promise<OrganizationDeletion>} The stored deletion.
   */
  public async insert(draft: OrganizationDeletionDraft): Promise<OrganizationDeletion> {
    const rows: OrganizationDeletionRow[] = await this.db
      .insert(organizationDeletions)
      .values({ ...draft, ownerUserId: draft.ownerUserId.toLowerCase() })
      .returning();
    const row: OrganizationDeletionRow | undefined = rows[0];
    if (row === undefined) {
      throw new Error('The insert of a deletion returned no row.');
    }
    return toDeletion(row);
  }

  /**
   * Method findPending
   *
   * @description
   * Loads the pending deletion of an organization, locked `FOR UPDATE` when asked.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {boolean} lock - Whether to lock it.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  public async findPending(
    organizationId: string,
    lock: boolean,
  ): Promise<OrganizationDeletion | null> {
    const query = this.db
      .select()
      .from(organizationDeletions)
      .where(
        and(
          eq(organizationDeletions.organizationId, organizationId),
          eq(organizationDeletions.status, 'pending'),
        ),
      )
      .limit(1);
    const rows: OrganizationDeletionRow[] = lock ? await query.for('update') : await query;
    return rows[0] === undefined ? null : toDeletion(rows[0]);
  }

  /**
   * Method findForUpdate
   *
   * @description
   * Loads and locks a deletion of an organization by id.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {string} deletionId - Id of the deletion.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  public async findForUpdate(
    organizationId: string,
    deletionId: string,
  ): Promise<OrganizationDeletion | null> {
    const rows: OrganizationDeletionRow[] = await this.db
      .select()
      .from(organizationDeletions)
      .where(
        and(
          eq(organizationDeletions.organizationId, organizationId),
          eq(organizationDeletions.id, deletionId),
        ),
      )
      .limit(1)
      .for('update');
    return rows[0] === undefined ? null : toDeletion(rows[0]);
  }

  /**
   * Method locate
   *
   * @description
   * Finds a deletion by its primary key across organizations, without a lock.
   *
   * @param {string} deletionId - Id of the deletion.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  public async locate(deletionId: string): Promise<OrganizationDeletion | null> {
    const rows: OrganizationDeletionRow[] = await this.db
      .select()
      .from(organizationDeletions)
      .where(eq(organizationDeletions.id, deletionId))
      .limit(1);
    return rows[0] === undefined ? null : toDeletion(rows[0]);
  }

  /**
   * Method update
   *
   * @description
   * Writes the end of a deletion that is still pending in the database.
   *
   * @param {OrganizationDeletion} deletion - The deletion after its end.
   * @returns {Promise<void>} Resolves once written.
   * @throws {Error} When no pending row has its id.
   */
  public async update(deletion: OrganizationDeletion): Promise<void> {
    const state: OrganizationDeletionState = deletion.snapshot;
    const updated: { id: string }[] = await this.db
      .update(organizationDeletions)
      .set({ status: state.status, endedAt: state.endedAt, updatedAt: sql`now()` })
      .where(
        and(
          eq(organizationDeletions.organizationId, state.organizationId),
          eq(organizationDeletions.id, state.id),
          eq(organizationDeletions.status, 'pending'),
        ),
      )
      .returning({ id: organizationDeletions.id });
    if (updated.length !== 1) {
      throw new Error('The deletion ended since it was loaded.');
    }
  }

  /**
   * Method listOwned
   *
   * @description
   * One page of at most `limit` pending deletions of the account, `deleteAt` after `now`, with the
   * name and address of each organization, and one row more to tell whether a page follows.
   *
   * @param {string} ownerUserId - The account.
   * @param {Date} now - The instant.
   * @param {PagePosition | null} after - Where the previous page ended.
   * @param {number} limit - Page size.
   * @returns {Promise<Page<OwnedOrganizationDeletionView>>} The page.
   */
  public async listOwned(
    ownerUserId: string,
    now: Date,
    after: PagePosition | null,
    limit: number,
  ): Promise<Page<OwnedOrganizationDeletionView>> {
    const rows: OwnedOrganizationDeletionView[] = await this.db
      .select({
        id: organizationDeletions.id,
        organizationId: organizationDeletions.organizationId,
        name: organizations.name,
        slug: organizations.slug,
        deleteAt: organizationDeletions.deleteAt,
      })
      .from(organizationDeletions)
      .innerJoin(organizations, eq(organizations.id, organizationDeletions.organizationId))
      .where(
        and(
          eq(organizationDeletions.ownerUserId, ownerUserId.toLowerCase()),
          eq(organizationDeletions.status, 'pending'),
          gt(organizationDeletions.deleteAt, now),
          after === null
            ? undefined
            : sql`(${organizationDeletions.deleteAt}, ${organizationDeletions.id}) > (${after.key}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(organizationDeletions.deleteAt), asc(organizationDeletions.id))
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      (row: OwnedOrganizationDeletionView): OwnedOrganizationDeletionView => row,
      (row: OwnedOrganizationDeletionView): PagePosition => ({
        key: row.deleteAt.toISOString(),
        id: row.id,
      }),
    );
  }

  /**
   * Reads pending deletions and their current sequences in one statement, including overdue ones.
   *
   * @param {string | null} after - The previous organization id.
   * @param {number} limit - Maximum number of items.
   * @returns {Promise<Page<PendingOrganizationDeletionView>>} The page.
   */
  public async listPending(
    after: string | null,
    limit: number,
  ): Promise<Page<PendingOrganizationDeletionView>> {
    const rows: PendingOrganizationDeletionView[] = await this.db
      .select({
        organizationId: organizationDeletions.organizationId,
        deletionSequence: organizations.deletionSequence,
        deletionId: organizationDeletions.id,
        deleteAt: organizationDeletions.deleteAt,
      })
      .from(organizationDeletions)
      .innerJoin(organizations, eq(organizations.id, organizationDeletions.organizationId))
      .where(
        and(
          eq(organizationDeletions.status, 'pending'),
          after === null ? undefined : gt(organizationDeletions.organizationId, after),
        ),
      )
      .orderBy(asc(organizationDeletions.organizationId))
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      (row) => row,
      (row) => ({ key: '', id: row.organizationId }),
    );
  }

  /**
   * Reads live rows and pending deletions, then tombstones for the remaining ids. The caller must
   * use a repeatable-read system transaction so both statements see the same snapshot.
   *
   * @param {readonly string[]} organizationIds - Normalized, distinct organization ids.
   * @returns {Promise<OrganizationDeletionStatesModel>} The known states and unknown ids.
   */
  public async lookupStates(
    organizationIds: readonly string[],
  ): Promise<OrganizationDeletionStatesModel> {
    if (organizationIds.length === 0) return { items: [], unknown: [] };
    const live = await this.db
      .select({
        organizationId: organizations.id,
        lifecycle: organizations.lifecycle,
        deletionSequence: organizations.deletionSequence,
        deletionId: organizationDeletions.id,
        deleteAt: organizationDeletions.deleteAt,
      })
      .from(organizations)
      .leftJoin(
        organizationDeletions,
        and(
          eq(organizationDeletions.organizationId, organizations.id),
          eq(organizationDeletions.status, 'pending'),
        ),
      )
      .where(
        and(
          inArray(organizations.id, [...organizationIds]),
          ne(organizations.lifecycle, 'deleted'),
        ),
      );
    const items: OrganizationDeletionStateModel[] = live.map(
      (row): OrganizationDeletionStateModel => {
        if (row.lifecycle === 'active' && row.deletionId === null && row.deleteAt === null) {
          return {
            organizationId: row.organizationId,
            status: 'active',
            deletionSequence: row.deletionSequence,
            pendingDeletion: null,
          };
        }
        if (
          row.lifecycle === 'deletion-scheduled' &&
          row.deletionId !== null &&
          row.deleteAt !== null &&
          row.deletionSequence >= 1
        ) {
          return {
            organizationId: row.organizationId,
            status: 'pending-deletion',
            deletionSequence: row.deletionSequence,
            pendingDeletion: { deletionId: row.deletionId, deleteAt: row.deleteAt },
          };
        }
        throw new Error('The organization deletion state is inconsistent.');
      },
    );
    const found: Set<string> = new Set<string>(live.map((row): string => row.organizationId));
    const missing: string[] = organizationIds.filter((id): boolean => !found.has(id));
    if (missing.length > 0) {
      const tombstones = await this.db
        .select({
          organizationId: deletedOrganizations.organizationId,
          deletionSequence: deletedOrganizations.deletionSequence,
        })
        .from(deletedOrganizations)
        .where(inArray(deletedOrganizations.organizationId, missing));
      for (const tombstone of tombstones) {
        found.add(tombstone.organizationId);
        items.push({ ...tombstone, status: 'deleted', pendingDeletion: null });
      }
    }
    return { items, unknown: organizationIds.filter((id): boolean => !found.has(id)) };
  }

  /**
   * Method claimDue
   *
   * @description
   * Finds the earliest due pending deletion and locks its organization `FOR NO KEY UPDATE SKIP
   * LOCKED`, the first lock of every deletion transition (the organization, then the deletion): a
   * cancellation or a scheduling that holds it is skipped, and a concurrent claim takes the next
   * one. The caller locks the deletion next and checks it again.
   *
   * @param {Date} now - The instant.
   * @returns {Promise<OrganizationDeletion | null>} The claimed deletion, or `null`.
   */
  public async claimDue(now: Date): Promise<OrganizationDeletion | null> {
    const rows: { deletion: OrganizationDeletionRow }[] = await this.db
      .select({ deletion: organizationDeletions })
      .from(organizationDeletions)
      .innerJoin(organizations, eq(organizations.id, organizationDeletions.organizationId))
      .where(
        and(eq(organizationDeletions.status, 'pending'), lte(organizationDeletions.deleteAt, now)),
      )
      .orderBy(asc(organizationDeletions.deleteAt), asc(organizationDeletions.id))
      .limit(1)
      .for('no key update', { of: organizations, skipLocked: true });
    return rows[0] === undefined ? null : toDeletion(rows[0].deletion);
  }
  // #endregion
}
