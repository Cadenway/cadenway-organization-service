/**
 * Interface KeyedOrganizationCreationUsage
 *
 * @description
 * What a user holds of the replay record budget of keyed creations at one instant, read up to the
 * budget only: the creations still running under a live lease, and the expiries of the newest
 * records still live, as many as the places the running creations leave
 * (`createOrganizationKeyedInternal`, "Replay record budget").
 */
export interface KeyedOrganizationCreationUsage {
  // #region Properties
  /**
   * Property running
   *
   * @description
   * The reservations whose lease is still live, counted up to the budget.
   *
   * @type {number}
   * @readonly
   */
  readonly running: number;

  /**
   * Property newestStoredExpiries
   *
   * @description
   * The expiries of the newest live records, at most as many as the budget minus `running`, in any
   * order. Fewer than that means the user holds fewer records.
   *
   * @type {readonly Date[]}
   * @readonly
   */
  readonly newestStoredExpiries: readonly Date[];

  /**
   * Property readAt
   *
   * @description
   * The instant of the read, on the clock the expiries are written on.
   *
   * @type {Date}
   * @readonly
   */
  readonly readAt: Date;
  // #endregion
}
