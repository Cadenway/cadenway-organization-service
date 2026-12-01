import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { Page } from '../../../../../application/models/pagination/page.model.js';
import type { PagePosition } from '../../../../../application/models/pagination/page-position.model.js';
import type { OwnershipTransferRepository } from '../../../../../application/ports/outbound/persistence/ownership-transfers/ownership-transfer-repository.port.js';
import type { ReceivedOwnershipTransferView } from '../../../../../application/projections/ownership-transfers/received-ownership-transfer-view.projection.js';
import { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferDraft } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-draft.value-object.js';
import type { OwnershipTransferState } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import { toPage } from '../../mappers/pagination/page.mapper.js';
import { directoryUsers } from '../../schemas/directory/directory-user.schema.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';
import { ownershipTransferRollouts } from '../../schemas/ownership-transfers/ownership-transfer-rollout.schema.js';
import { ownershipTransfers } from '../../schemas/ownership-transfers/ownership-transfer.schema.js';

/**
 * Type OwnershipTransferRow
 *
 * @description
 * A row of `ownership_transfers`.
 */
type OwnershipTransferRow = typeof ownershipTransfers.$inferSelect;

/**
 * Interface ReceivedRow
 *
 * @description
 * A row of the received list.
 */
interface ReceivedRow {
  // #region Properties
  /** Id of the transfer. */
  readonly id: string;

  /** The organization. */
  readonly organizationId: string;

  /** Its name. */
  readonly organizationName: string;

  /** Its address. */
  readonly organizationSlug: string;

  /** The owner who asked. */
  readonly fromUserId: string;

  /** Their name, `null` once deleted. */
  readonly requesterName: string | null;

  /** When it was asked, the sort key. */
  readonly requestedAt: Date;

  /** When it expires. */
  readonly expiresAt: Date;
  // #endregion
}

/**
 * Function toTransfer
 *
 * @description
 * The transfer of a row.
 *
 * @param {OwnershipTransferRow} row - The row.
 * @returns {OwnershipTransfer} The transfer.
 */
function toTransfer(row: OwnershipTransferRow): OwnershipTransfer {
  const state: OwnershipTransferState = {
    id: row.id,
    organizationId: row.organizationId,
    fromMemberId: row.fromMemberId,
    fromUserId: row.fromUserId,
    toMemberId: row.toMemberId,
    toUserId: row.toUserId,
    status: row.status,
    reason: row.reason,
    requestedAt: row.requestedAt,
    expiresAt: row.expiresAt,
    answeredAt: row.answeredAt,
    version: row.version,
  };
  return OwnershipTransfer.restore(state);
}

/**
 * Function before
 *
 * @description
 * The condition of the transfers after a position of the received list, most recent first.
 *
 * @param {PagePosition | null} after - Where the previous page ended, or `null`.
 * @returns {SQL | undefined} The condition, or none for the first page.
 */
function before(after: PagePosition | null): SQL | undefined {
  return after === null
    ? undefined
    : sql`(${ownershipTransfers.requestedAt}, ${ownershipTransfers.id}) < (${after.key}::timestamptz, ${after.id}::uuid)`;
}

/**
 * Class DrizzleOwnershipTransferRepository
 *
 * @description
 * `OwnershipTransferRepository` on `ownership_transfers`, in the transaction of its unit of work.
 */
export class DrizzleOwnershipTransferRepository implements OwnershipTransferRepository {
  // #region Properties
  /**
   * Property db
   *
   * @description
   * The Drizzle database of the transaction.
   *
   * @type {TransactionDatabase}
   * @readonly
   */
  private readonly db: TransactionDatabase;
  // #endregion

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
  public constructor(db: TransactionDatabase) {
    this.db = db;
  }
  // #endregion

  // #region Methods
  /**
   * Method lockRollout
   *
   * @description
   * Locks the row of `ownership_transfer_rollouts` and reads it.
   *
   * @returns {Promise<boolean>} Whether the routes were on.
   * @throws {Error} When the row the migration inserts is missing.
   */
  public async lockRollout(): Promise<boolean> {
    const rows: { enabled: boolean }[] = await this.db
      .select({ enabled: ownershipTransferRollouts.enabled })
      .from(ownershipTransferRollouts)
      .where(eq(ownershipTransferRollouts.id, 1))
      .for('update');
    const row: { enabled: boolean } | undefined = rows[0];
    if (row === undefined) {
      throw new Error('The row of ownership_transfer_rollouts is missing.');
    }
    return row.enabled;
  }

  /**
   * Method saveRollout
   *
   * @description
   * Writes the switch in the locked row.
   *
   * @param {boolean} enabled - Whether the routes are on.
   * @returns {Promise<void>} Resolves once written.
   */
  public async saveRollout(enabled: boolean): Promise<void> {
    await this.db
      .update(ownershipTransferRollouts)
      .set({ enabled, changedAt: sql`now()` })
      .where(eq(ownershipTransferRollouts.id, 1));
  }

  /**
   * Method expireAllPending
   *
   * @description
   * Stores every pending transfer as expired, at version 2, by the partial pending index.
   *
   * @returns {Promise<number>} How many transfers it closed.
   */
  public async expireAllPending(): Promise<number> {
    const closed: { id: string }[] = await this.db
      .update(ownershipTransfers)
      .set({ status: 'expired', version: 2, updatedAt: sql`now()` })
      .where(eq(ownershipTransfers.status, 'pending'))
      .returning({ id: ownershipTransfers.id });
    return closed.length;
  }

  /**
   * Method insert
   *
   * @description
   * Stores a new transfer and reads back its id.
   *
   * @param {OwnershipTransferDraft} draft - The transfer.
   * @returns {Promise<OwnershipTransfer>} The stored transfer.
   */
  public async insert(draft: OwnershipTransferDraft): Promise<OwnershipTransfer> {
    const rows: OwnershipTransferRow[] = await this.db
      .insert(ownershipTransfers)
      .values({ ...draft, fromUserId: draft.fromUserId, toUserId: draft.toUserId })
      .returning();
    const row: OwnershipTransferRow | undefined = rows[0];
    if (row === undefined) {
      throw new Error('The insert of a transfer of ownership returned no row.');
    }
    return toTransfer(row);
  }

  /**
   * Method update
   *
   * @description
   * Writes the status, the reason and the answer of a transfer from its previous version.
   *
   * @param {OwnershipTransfer} transfer - The transfer after the change.
   * @returns {Promise<void>} Resolves once written.
   * @throws {Error} When no row has the previous version.
   */
  public async update(transfer: OwnershipTransfer): Promise<void> {
    const state: OwnershipTransferState = transfer.snapshot;
    const updated: { id: string }[] = await this.db
      .update(ownershipTransfers)
      .set({
        status: state.status,
        reason: state.reason,
        answeredAt: state.answeredAt,
        version: state.version,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(ownershipTransfers.organizationId, state.organizationId),
          eq(ownershipTransfers.id, state.id),
          eq(ownershipTransfers.version, state.version - 1),
        ),
      )
      .returning({ id: ownershipTransfers.id });
    if (updated.length !== 1) {
      throw new Error('The transfer of ownership changed since it was loaded.');
    }
  }

  /**
   * Method findLatest
   *
   * @description
   * The most recently requested transfer of an organization.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  public async findLatest(organizationId: string): Promise<OwnershipTransfer | null> {
    const rows: OwnershipTransferRow[] = await this.db
      .select()
      .from(ownershipTransfers)
      .where(eq(ownershipTransfers.organizationId, organizationId))
      // The id is a UUID v7 of the database clock, assigned in the order the requests of the
      // organization serialize on its lock, unlike the clock of a replica.
      .orderBy(desc(ownershipTransfers.id))
      .limit(1);
    const row: OwnershipTransferRow | undefined = rows[0];
    return row === undefined ? null : toTransfer(row);
  }

  /**
   * Method findPending
   *
   * @description
   * The stored `pending` transfer of an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {boolean} lock - Whether to lock it `FOR UPDATE`.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  public async findPending(
    organizationId: string,
    lock: boolean,
  ): Promise<OwnershipTransfer | null> {
    const query = this.db
      .select()
      .from(ownershipTransfers)
      .where(
        and(
          eq(ownershipTransfers.organizationId, organizationId),
          eq(ownershipTransfers.status, 'pending'),
        ),
      )
      .limit(1);
    const rows: OwnershipTransferRow[] = await (lock ? query.for('update') : query);
    const row: OwnershipTransferRow | undefined = rows[0];
    return row === undefined ? null : toTransfer(row);
  }

  /**
   * Method findPendingOfRecipientForUpdate
   *
   * @description
   * Locks the pending transfer of an organization proposed to a membership.
   *
   * @param {string} organizationId - The organization.
   * @param {string} memberId - The membership of the proposed owner.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  public async findPendingOfRecipientForUpdate(
    organizationId: string,
    memberId: string,
  ): Promise<OwnershipTransfer | null> {
    const rows: OwnershipTransferRow[] = await this.db
      .select()
      .from(ownershipTransfers)
      .where(
        and(
          eq(ownershipTransfers.organizationId, organizationId),
          eq(ownershipTransfers.status, 'pending'),
          eq(ownershipTransfers.toMemberId, memberId),
        ),
      )
      .limit(1)
      .for('update');
    const row: OwnershipTransferRow | undefined = rows[0];
    return row === undefined ? null : toTransfer(row);
  }

  /**
   * Method findForUpdate
   *
   * @description
   * Locks a transfer of an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {string} transferId - The transfer.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  public async findForUpdate(
    organizationId: string,
    transferId: string,
  ): Promise<OwnershipTransfer | null> {
    const rows: OwnershipTransferRow[] = await this.db
      .select()
      .from(ownershipTransfers)
      .where(
        and(
          eq(ownershipTransfers.organizationId, organizationId),
          eq(ownershipTransfers.id, transferId),
        ),
      )
      .for('update');
    const row: OwnershipTransferRow | undefined = rows[0];
    return row === undefined ? null : toTransfer(row);
  }

  /**
   * Method locate
   *
   * @description
   * Finds a transfer by its primary key across organizations.
   *
   * @param {string} transferId - The transfer.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  public async locate(transferId: string): Promise<OwnershipTransfer | null> {
    const rows: OwnershipTransferRow[] = await this.db
      .select()
      .from(ownershipTransfers)
      .where(eq(ownershipTransfers.id, transferId))
      .limit(1);
    const row: OwnershipTransferRow | undefined = rows[0];
    return row === undefined ? null : toTransfer(row);
  }

  /**
   * Method listReceived
   *
   * @description
   * One page of the pending transfers proposed to an account, by
   * `ownership_transfers_recipient_pending_index`, with the organization and the name of the
   * requester (`null` for a deleted account).
   *
   * @param {string} userId - The account of the proposed owner.
   * @param {Date} now - The instant that tells pending from expired.
   * @param {PagePosition | null} after - Where the previous page ended.
   * @param {number} limit - Page size.
   * @returns {Promise<Page<ReceivedOwnershipTransferView>>} The page.
   */
  public async listReceived(
    userId: string,
    now: Date,
    after: PagePosition | null,
    limit: number,
  ): Promise<Page<ReceivedOwnershipTransferView>> {
    const rows: ReceivedRow[] = await this.db
      .select({
        id: ownershipTransfers.id,
        organizationId: ownershipTransfers.organizationId,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
        fromUserId: ownershipTransfers.fromUserId,
        requesterName: sql<
          string | null
        >`case when ${directoryUsers.deleted} then null else ${directoryUsers.name} end`,
        requestedAt: ownershipTransfers.requestedAt,
        expiresAt: ownershipTransfers.expiresAt,
      })
      .from(ownershipTransfers)
      .innerJoin(organizations, eq(organizations.id, ownershipTransfers.organizationId))
      .leftJoin(directoryUsers, eq(directoryUsers.userId, ownershipTransfers.fromUserId))
      .where(
        and(
          eq(ownershipTransfers.toUserId, userId),
          eq(ownershipTransfers.status, 'pending'),
          gt(ownershipTransfers.expiresAt, now),
          before(after),
        ),
      )
      .orderBy(desc(ownershipTransfers.requestedAt), desc(ownershipTransfers.id))
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      (row: ReceivedRow): ReceivedOwnershipTransferView => ({
        id: row.id,
        organization: {
          id: row.organizationId,
          name: row.organizationName,
          slug: row.organizationSlug,
        },
        requestedBy: { userId: row.fromUserId, name: row.requesterName },
        expiresAt: row.expiresAt,
      }),
      (row: ReceivedRow): PagePosition => ({ key: row.requestedAt.toISOString(), id: row.id }),
    );
  }
  // #endregion
}
