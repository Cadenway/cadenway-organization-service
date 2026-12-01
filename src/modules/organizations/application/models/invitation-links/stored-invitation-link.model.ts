import type { InvitationLink } from '../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';

/**
 * Interface StoredInvitationLink
 *
 * @description
 * The current invitation link of an organization with its sealed token, which only the owner and
 * the admins see once opened.
 */
export interface StoredInvitationLink {
  // #region Properties
  /**
   * Property link
   *
   * @description
   * The link.
   *
   * @type {InvitationLink}
   * @readonly
   */
  readonly link: InvitationLink;

  /**
   * Property sealedToken
   *
   * @description
   * Its token, encrypted at rest.
   *
   * @type {string}
   * @readonly
   */
  readonly sealedToken: string;
  // #endregion
}
