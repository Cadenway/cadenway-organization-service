import type { IssuedInvitationLinkToken } from '../../../application/models/invitation-links/issued-invitation-link-token.model.js';
import type { InvitationLinkSecrets } from '../../../application/ports/outbound/security/invitation-links/invitation-link-secrets.port.js';

/**
 * Class UnconfiguredInvitationLinkSecrets
 *
 * @description
 * `InvitationLinkSecrets` of a replica without `INVITATION_LINK_SECRET`: the invitation link
 * routes are not served then, so nothing calls it; a call fails rather than issue a token it could
 * never recognize again.
 */
export class UnconfiguredInvitationLinkSecrets implements InvitationLinkSecrets {
  // #region Methods
  /**
   * Method issue
   *
   * @description
   * Refuses: no key.
   *
   * @returns {IssuedInvitationLinkToken} Never.
   * @throws {Error} Always.
   */
  public issue(): IssuedInvitationLinkToken {
    throw UnconfiguredInvitationLinkSecrets.missing();
  }

  /**
   * Method digestOf
   *
   * @description
   * Refuses: no key.
   *
   * @returns {string} Never.
   * @throws {Error} Always.
   */
  public digestOf(): string {
    throw UnconfiguredInvitationLinkSecrets.missing();
  }

  /**
   * Method seal
   *
   * @description
   * Refuses: no key.
   *
   * @returns {string} Never.
   * @throws {Error} Always.
   */
  public seal(): string {
    throw UnconfiguredInvitationLinkSecrets.missing();
  }

  /**
   * Method open
   *
   * @description
   * Refuses: no key.
   *
   * @returns {string | null} Never.
   * @throws {Error} Always.
   */
  public open(): string | null {
    throw UnconfiguredInvitationLinkSecrets.missing();
  }

  /**
   * Method missing
   *
   * @description
   * The error of every call.
   *
   * @returns {Error} The error.
   */
  private static missing(): Error {
    return new Error('INVITATION_LINK_SECRET is not configured.');
  }
  // #endregion
}
