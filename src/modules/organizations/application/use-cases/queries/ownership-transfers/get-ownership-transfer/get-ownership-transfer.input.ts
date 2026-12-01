/**
 * Interface GetOwnershipTransferInput
 *
 * @description
 * The reading of the transfer of the organization by its owner ("Zone sensible").
 */
export interface GetOwnershipTransferInput {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The organization of the verified internal token. */
  readonly organizationId: string;
  // #endregion
}
