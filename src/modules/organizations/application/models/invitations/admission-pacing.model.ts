/**
 * Constant KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS
 *
 * @description
 * How long, in planned pauses, a keyed batch with a new key waits for the admission lock of its
 * organization before it answers an internal error: about a second, far beyond the few statements
 * an admission holds it for, so only a stalled database transaction exhausts it.
 *
 * @type {number}
 */
export const KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS: number = 1_000;

/**
 * Interface AdmissionPacing
 *
 * @description
 * How a keyed batch waits for the admission lock of its organization between two attempts,
 * outside any transaction: the total wait it may plan, and how it sleeps and draws its jitter.
 */
export interface AdmissionPacing {
  // #region Properties
  /**
   * Property waitMs
   *
   * @description
   * The most the pauses between attempts add up to, in milliseconds.
   *
   * @type {number}
   * @readonly
   */
  readonly waitMs: number;

  /**
   * Property pause
   *
   * @description
   * Sleeps for a number of milliseconds.
   *
   * @type {(milliseconds: number) => Promise<void>}
   * @readonly
   */
  readonly pause: (milliseconds: number) => Promise<void>;

  /**
   * Property jitter
   *
   * @description
   * A number in [0, 1) that spreads the pauses of concurrent requests.
   *
   * @type {() => number}
   * @readonly
   */
  readonly jitter: () => number;
  // #endregion
}
