/**
 * The few values an action needs to be read (`AuditDetails` of `components/audit-log.yaml`), each
 * present only for the actions that list it. Never a secret, a token, a password or the content
 * of a task. `previousOwnerName` is never given: the recorder reads it from the user directory by
 * `previousOwnerUserId`.
 */
export interface AuditDetails {
  // #region Properties
  /** The role after the action, or the role a removed member had. */
  readonly role?: string;

  /** The role before a change of role. */
  readonly previousRole?: string;

  /** The members of the organization profile that changed. */
  readonly changed?: readonly string[];

  /** The plan after a change of subscription, or the plan a scheduled change moves to. */
  readonly plan?: string;

  /** Seats billed after a seat change, or the quantity the owner asked for a scheduled decrease. */
  readonly seatQuantity?: number;

  /** When a scheduled seat or plan change takes effect, the renewal, as the event carries it. */
  readonly effectiveAt?: string;

  /** The metric of a quota. */
  readonly metric?: string;

  /** The threshold a quota crossed, in percent. */
  readonly thresholdPercent?: number;

  /** How many days an invitation link works. */
  readonly validityDays?: number;

  /** The domain an invitation link is kept to, or `null` for anybody. */
  readonly allowedEmailDomain?: string | null;

  /** Why a transfer of ownership ended without happening. */
  readonly reason?: string;

  /** The account of the previous owner of a transfer of ownership. */
  readonly previousOwnerUserId?: string;
  // #endregion
}
