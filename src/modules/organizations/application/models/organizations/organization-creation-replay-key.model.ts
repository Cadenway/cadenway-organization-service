/**
 * Interface OrganizationCreationReplayKey
 *
 * @description
 * An `Idempotency-Key` of a keyed creation scoped to its acting user: the same key from another
 * user never replays (`createOrganizationKeyedInternal`, "Idempotency").
 */
export interface OrganizationCreationReplayKey {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property key
   *
   * @description
   * The key, a lowercased UUIDv7; the store keeps only its digest.
   *
   * @type {string}
   * @readonly
   */
  readonly key: string;
  // #endregion
}
