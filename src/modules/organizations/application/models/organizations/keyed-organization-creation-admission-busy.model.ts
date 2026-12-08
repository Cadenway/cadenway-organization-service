/**
 * Class KeyedOrganizationCreationAdmissionBusyError
 *
 * @description
 * A keyed creation that found the admission lock of its user taken by other requests of the same
 * user for longer than `KEYED_ORGANIZATION_CREATION_ADMISSION_WAIT_MS`: it reserved, created and
 * recorded nothing and answers the service's internal error, without `Idempotency-Key-Status`, so
 * the gateway answers a retryable `503` and the outcome stays unknown to the client, as it is.
 */
export class KeyedOrganizationCreationAdmissionBusyError extends Error {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Names the attempts, never the key nor the user.
   *
   * @param {number} attempts - How many times the lock was tried.
   * @constructor
   */
  public constructor(public readonly attempts: number) {
    super(
      `The admission lock of keyed organization creations stayed taken after ${String(attempts)} attempts.`,
    );
    this.name = 'KeyedOrganizationCreationAdmissionBusyError';
  }
  // #endregion
}
