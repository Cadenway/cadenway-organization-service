import type { InvitationLinkDraft } from './invitation-link-draft.value-object.js';

/**
 * Interface InvitationLinkState
 *
 * @description
 * The stored invitation link of an organization, without its token, which only infrastructure
 * reads and writes.
 */
export interface InvitationLinkState extends InvitationLinkDraft {
  // #region Properties
  /**
   * Property id
   *
   * @description
   * Id of the link, a UUID v7, new at each creation and regeneration (`invitationLinkId`).
   *
   * @type {string}
   * @readonly
   */
  readonly id: string;
  // #endregion
}
