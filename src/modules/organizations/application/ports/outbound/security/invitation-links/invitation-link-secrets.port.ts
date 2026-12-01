import type { IssuedInvitationLinkToken } from '../../../../models/invitation-links/issued-invitation-link-token.model.js';

/**
 * Interface InvitationLinkSecrets
 *
 * @description
 * The random tokens of the invitation links, their keyed digest and the encryption at rest of the
 * tokens and of the replayed answers that hold them.
 */
export interface InvitationLinkSecrets {
  // #region Methods
  /**
   * Method issue
   *
   * @description
   * A new random token, with its digest and its sealed form.
   *
   * @returns {IssuedInvitationLinkToken} The token.
   */
  issue(): IssuedInvitationLinkToken;

  /**
   * Method digestOf
   *
   * @description
   * The keyed digest of a well-formed token, to find its link.
   *
   * @param {string} token - The token.
   * @returns {string} Its digest.
   */
  digestOf(token: string): string;

  /**
   * Method seal
   *
   * @description
   * Encrypts a text for storage, authenticated.
   *
   * @param {string} text - The text.
   * @returns {string} Its sealed form.
   */
  seal(text: string): string;

  /**
   * Method open
   *
   * @description
   * Decrypts a text `seal` produced with the current key.
   *
   * @param {string} sealed - The sealed form.
   * @returns {string | null} The text, or `null` when it was sealed with another key, a retired
   * `INVITATION_LINK_SECRET`, or altered: the caller treats it as gone.
   */
  open(sealed: string): string | null;
  // #endregion
}
