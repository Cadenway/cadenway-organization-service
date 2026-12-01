/** An organization the audit purge has work for. */
export interface DueOrganization {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /** Whether the Billing projection confirms its plan; without it, the purge asks Billing first. */
  readonly confirmed: boolean;
  // #endregion
}
