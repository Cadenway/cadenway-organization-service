/**
 * Interface UnitOfWorkOptions
 *
 * @description
 * How the transaction of a unit of work is opened.
 */
export interface UnitOfWorkOptions {
  // #region Properties
  /**
   * Property readOnly
   *
   * @description
   * Opens a read-only transaction, for a query.
   *
   * @type {boolean | undefined}
   * @readonly
   */
  readonly readOnly?: boolean;

  /** Keeps all reads in this transaction on the same snapshot when requested. */
  readonly isolationLevel?: 'repeatable read';

  /**
   * Opens the tenant transaction of a request for an organization whose deletion is scheduled or
   * done too. Without it, `runInRequestOrganization` refuses such an organization with
   * `OrganizationInactiveError` (`organization-not-found`) before the work (the access cut of the deletion): only the scheduling
   * itself, for its replays and its `409`, and the handlers of events reach it.
   */
  readonly reachInactive?: boolean;
  // #endregion
}
