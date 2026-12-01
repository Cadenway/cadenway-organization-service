/**
 * Class StaleLockSetError
 *
 * @description
 * A unit of work found, under its locks, a row naming an account whose directory entry it did not
 * hold first (a transfer created or replaced between its first read and its lock). Taking that
 * entry now would break the order every audited use case takes its locks in, so the work throws
 * this before any write, the transaction rolls back, and the use case runs it again from the start.
 */
export class StaleLockSetError extends Error {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Reports the change found under the locks.
   *
   * @constructor
   */
  public constructor() {
    super('A row changed between the first read and its lock; the work runs again.');
    this.name = 'StaleLockSetError';
  }
  // #endregion

  // #region Methods
  /**
   * Method within
   *
   * @description
   * Whether an error is a `StaleLockSetError` or carries one in its `cause` chain, as a transaction
   * runner may wrap it.
   *
   * @param {unknown} error - What a unit of work rejected with.
   * @returns {boolean} Whether the work should run again.
   */
  public static within(error: unknown): boolean {
    let current: unknown = error;
    for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
      if (current instanceof StaleLockSetError) {
        return true;
      }
      current = current.cause;
    }
    return false;
  }
  // #endregion
}
