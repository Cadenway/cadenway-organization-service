import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferDraft } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-draft.value-object.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { ReceivedOwnershipTransferView } from '../../../../projections/ownership-transfers/received-ownership-transfer-view.projection.js';

/**
 * Interface OwnershipTransferRepository
 *
 * @description
 * The transfers of ownership. Every method filters on its organization in a tenant transaction,
 * except `locate`, `findPendingOfAccountForUpdate` and `listReceived`, which name the transfer or
 * the account and run in a system transaction only.
 */
export interface OwnershipTransferRepository {
  // #region Methods
  /**
   * Method saveRecipientVersion
   *
   * @description
   * Writes the version of the proposed owner's membership a locked pending transfer follows, after
   * a change of role this release made and the contract keeps the transfer through.
   *
   * @param {OwnershipTransfer} transfer - The transfer after `followRecipient`.
   * @returns {Promise<void>} Resolves once written.
   */
  saveRecipientVersion(transfer: OwnershipTransfer): Promise<void>;

  /**
   * Method insert
   *
   * @description
   * Stores a new transfer, whose id PostgreSQL assigns.
   *
   * @param {OwnershipTransferDraft} draft - The transfer.
   * @returns {Promise<OwnershipTransfer>} The stored transfer.
   */
  insert(draft: OwnershipTransferDraft): Promise<OwnershipTransfer>;

  /**
   * Method update
   *
   * @description
   * Writes the end of a locked transfer, from its previous version only.
   *
   * @param {OwnershipTransfer} transfer - The transfer after the change.
   * @returns {Promise<void>} Resolves once written.
   */
  update(transfer: OwnershipTransfer): Promise<void>;

  /**
   * Method findLatest
   *
   * @description
   * The most recently requested transfer of an organization, without a lock.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  findLatest(organizationId: string): Promise<OwnershipTransfer | null>;

  /**
   * Method findPending
   *
   * @description
   * The stored `pending` transfer of an organization, expired or not, with `FOR UPDATE` when asked.
   *
   * @param {string} organizationId - The organization.
   * @param {boolean} lock - Whether to lock it until the commit.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  findPending(organizationId: string, lock: boolean): Promise<OwnershipTransfer | null>;

  /**
   * Method findPendingOfRecipientForUpdate
   *
   * @description
   * Locks the stored `pending` transfer of an organization proposed to a membership.
   *
   * @param {string} organizationId - The organization.
   * @param {string} memberId - The membership of the proposed owner.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  findPendingOfRecipientForUpdate(
    organizationId: string,
    memberId: string,
  ): Promise<OwnershipTransfer | null>;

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
  findForUpdate(organizationId: string, transferId: string): Promise<OwnershipTransfer | null>;

  /**
   * Method locate
   *
   * @description
   * Finds a transfer by id across organizations, without a lock: a system read that only locates
   * its organization for the answer of the proposed owner.
   *
   * @param {string} transferId - The transfer.
   * @returns {Promise<OwnershipTransfer | null>} The transfer, or `null`.
   */
  locate(transferId: string): Promise<OwnershipTransfer | null>;

  /**
   * Method listReceived
   *
   * @description
   * One page of the pending transfers, not expired at `now`, proposed to an account in every
   * organization, the most recent first. A system read filtered on the account.
   *
   * @param {string} userId - The account of the proposed owner.
   * @param {Date} now - The instant that tells pending from expired.
   * @param {PagePosition | null} after - Where the previous page ended.
   * @param {number} limit - Page size.
   * @returns {Promise<Page<ReceivedOwnershipTransferView>>} The page.
   */
  listReceived(
    userId: string,
    now: Date,
    after: PagePosition | null,
    limit: number,
  ): Promise<Page<ReceivedOwnershipTransferView>>;
  // #endregion
}
