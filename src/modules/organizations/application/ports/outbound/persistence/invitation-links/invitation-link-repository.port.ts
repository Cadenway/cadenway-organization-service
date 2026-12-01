import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import type { IssuedInvitationLinkToken } from '../../../../models/invitation-links/issued-invitation-link-token.model.js';
import type { StoredInvitationLink } from '../../../../models/invitation-links/stored-invitation-link.model.js';

/**
 * Interface InvitationLinkRepository
 *
 * @description
 * The invitation link slot of each organization and the link in it
 * (`openapi/internal/organization-service.yaml`, "Invitation link").
 */
export interface InvitationLinkRepository {
  // #region Methods
  /**
   * Method lockSlot
   *
   * @description
   * Takes the lock every write of the link and every acceptance takes first: the slot row of the
   * organization, created on first use, `SELECT … FOR UPDATE` until the commit; then reads the
   * current link in it.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<StoredInvitationLink | null>} The current link, or `null` when it is off.
   * A wait beyond the lock timeout of the role rejects, which `lockTimedOut` of the unit of work
   * recognizes.
   */
  lockSlot(organizationId: string): Promise<StoredInvitationLink | null>;

  /**
   * Method find
   *
   * @description
   * Reads the current link of an organization without a lock.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<StoredInvitationLink | null>} The current link, or `null`.
   */
  find(organizationId: string): Promise<StoredInvitationLink | null>;

  /**
   * Method replace
   *
   * @description
   * Puts a new link, with a new id from `uuidv7()` and a new token, in the locked slot, ending the
   * previous one in the same statement.
   *
   * @param {InvitationLinkDraft} draft - The new link.
   * @param {IssuedInvitationLinkToken} token - Its token, of which only the digest and the sealed
   * form are stored.
   * @returns {Promise<StoredInvitationLink>} The stored link.
   */
  replace(
    draft: InvitationLinkDraft,
    token: IssuedInvitationLinkToken,
  ): Promise<StoredInvitationLink>;

  /**
   * Method disable
   *
   * @description
   * Empties the locked slot: the token stops working for every acceptance that commits after it.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<void>} Resolves once written.
   */
  disable(organizationId: string): Promise<void>;

  /**
   * Method locate
   *
   * @description
   * Finds the current link of a token digest across organizations, without a lock: a system read
   * that only locates the organization, never the decision of an acceptance.
   *
   * @param {string} tokenDigest - The keyed digest of the token.
   * @returns {Promise<InvitationLink | null>} The link, or `null`.
   */
  locate(tokenDigest: string): Promise<InvitationLink | null>;
  // #endregion
}
