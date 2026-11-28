/**
 * Class KeyedInvitationBatchAdmissionBusyError
 *
 * @description
 * A keyed invitation batch with a new key that could not take the admission lock of its
 * organization within the bounded wait (`KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS`): another
 * admission of the organization held it at every attempt, which only a stalled database
 * transaction explains, since an admission holds it for a few statements. Nothing was reserved,
 * written, sent or emitted. It is no refusal of the contract: the request answers the service's
 * ordinary internal error, which the gateway turns into its public `503 upstream.failed`; neither
 * `409 idempotency.request-in-progress` (no request of this key runs) nor
 * `429 invitation.keyed-batch-limit-reached` (the budget was never read) would be true.
 */
export class KeyedInvitationBatchAdmissionBusyError extends Error {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Names the organization and the attempts made, never the key or the addresses.
   *
   * @param {string} organizationId - The organization of the batch.
   * @param {number} attempts - The attempts made to take the lock.
   * @constructor
   */
  public constructor(
    public readonly organizationId: string,
    public readonly attempts: number,
  ) {
    // The kit logs this error once, on the completion line of the 500: its message and its own
    // fields (`organizationId`, `attempts`) carry what an operator needs, ids and counts only.
    super(
      `The admission lock of keyed invitation batches of organization ${organizationId} stayed taken after ${String(attempts)} attempts.`,
    );
    this.name = 'KeyedInvitationBatchAdmissionBusyError';
  }
  // #endregion
}
