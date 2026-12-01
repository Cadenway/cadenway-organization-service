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
   * Decrypts a text `seal` produced.
   *
   * @param {string} sealed - The sealed form.
   * @returns {string} The text.
   * @throws {Error} When the sealed form was altered or sealed with another key.
   */
  open(sealed: string): string;
  // #endregion
}
