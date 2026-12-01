/**
 * Constant TOKEN_FORM
 *
 * @description
 * The form of a token organization-service issues (`InvitationLinkToken` of
 * `components/invitation-link.yaml`): 22 to 64 characters of `A-Z`, `a-z`, `0-9`, `-` and `_`.
 *
 * @type {RegExp}
 */
const TOKEN_FORM: RegExp = /^[A-Za-z0-9_-]{22,64}$/u;

/**
 * Function isWellFormedInvitationLinkToken
 *
 * @description
 * Whether a token sent to the inspection or the acceptance has the form of a token at all. Any
 * other string answers like an unknown token, `404 invitation-link.not-found`, without being looked
 * up, so the shape of a token tells nothing (`InvitationLinkTokenRequest`).
 *
 * @param {string} token - The token as sent.
 * @returns {boolean} Whether it may be compared.
 */
export function isWellFormedInvitationLinkToken(token: string): boolean {
  return TOKEN_FORM.test(token);
}
