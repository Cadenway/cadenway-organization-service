/**
 * Interface CreateOrganizationKeyedInput
 *
 * @description
 * A creation form sent with an `Idempotency-Key` (`POST /internal/v1/organization-creations`), its
 * creator and its key (`OrganizationCreation` of the contract).
 */
export interface CreateOrganizationKeyedInput {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token, the future owner, to whom the key is scoped.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property idempotencyKey
   *
   * @description
   * The `Idempotency-Key` as received, a UUIDv7.
   *
   * @type {string}
   * @readonly
   */
  readonly idempotencyKey: string;

  /**
   * Property name
   *
   * @description
   * Name as typed.
   *
   * @type {string}
   * @readonly
   */
  readonly name: string;

  /**
   * Property slug
   *
   * @description
   * Address to use, or `null` to derive it from the name.
   *
   * @type {string | null}
   * @readonly
   */
  readonly slug: string | null;

  /**
   * Property teamSize
   *
   * @description
   * "Taille de l'équipe".
   *
   * @type {string}
   * @readonly
   */
  readonly teamSize: string;

  /**
   * Property primaryUse
   *
   * @description
   * "Usage principal".
   *
   * @type {string}
   * @readonly
   */
  readonly primaryUse: string;

  /**
   * Property inviteEmails
   *
   * @description
   * Addresses to invite as `member`, possibly repeated.
   *
   * @type {readonly string[]}
   * @readonly
   */
  readonly inviteEmails: readonly string[];

  /**
   * The client address the gateway forwarded with the request (`X-Forwarded-For`), for the audit
   * log; absent or `null` when none was forwarded.
   */
  readonly clientAddress?: string | null;
  // #endregion
}
