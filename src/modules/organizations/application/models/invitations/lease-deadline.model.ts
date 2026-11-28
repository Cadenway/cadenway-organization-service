/**
 * Interface LeaseDeadline
 *
 * @description
 * How the lease of a keyed batch bounds its transaction (`InvitationBatchReplayRepository.bound`):
 * each timeout is the shorter of the time the lease leaves (less the commit margin) and the role's
 * own; these flags tell where the lease is the shorter, so a cancellation on that timeout is the
 * batch reaching its deadline, and anywhere else an ordinary timeout of the database.
 */
export interface LeaseDeadline {
  // #region Properties
  /**
   * Property governsStatements
   *
   * @description
   * Whether the lease set `statement_timeout`, being shorter than the role's.
   *
   * @type {boolean}
   * @readonly
   */
  readonly governsStatements: boolean;

  /**
   * Property governsIdle
   *
   * @description
   * Whether the lease set `idle_in_transaction_session_timeout`, being shorter than the role's.
   *
   * @type {boolean}
   * @readonly
   */
  readonly governsIdle: boolean;
  // #endregion
}
