/**
 * Interface ReceivedOwnershipTransferView
 *
 * @description
 * A pending transfer proposed to the actor ("Camille Martin vous propose de devenir propriétaire
 * d’Atelier Nord", `ReceivedOwnershipTransfer`).
 */
export interface ReceivedOwnershipTransferView {
  // #region Properties
  /** Id of the transfer. */
  readonly id: string;

  /** The organization. */
  readonly organization: { readonly id: string; readonly name: string; readonly slug: string };

  /** The owner who asked; `name` is `null` once the account is deleted. */
  readonly requestedBy: { readonly userId: string; readonly name: string | null };

  /** When it stops being acceptable. */
  readonly expiresAt: Date;
  // #endregion
}
