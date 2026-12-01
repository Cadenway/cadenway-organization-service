/**
 * One stored audit entry, as `AuditEntry` of `components/audit-log.yaml` answers it, with whether
 * each account it names is deleted, which the contract does not answer but the CSV shows as
 * « Ancien membre ». The category, the action and the types are open strings: a later release may
 * have recorded values this one does not know.
 */
export interface AuditEntryView {
  // #region Properties
  /** Id of the entry, a UUID v7. */
  readonly id: string;

  /**
   * When the action was committed, UTC ISO 8601 to the microsecond the log stores, without the
   * trailing zeros of the fraction (`2026-11-07T18:03:00Z`).
   */
  readonly occurredAt: string;

  /** The group of the action. */
  readonly category: string;

  /** What happened. */
  readonly action: string;

  /**
   * Who did it, with the name recorded then: `null` for the system, an account never known, and a
   * deleted account (`deleted`), whose name is hidden even before it is cleared.
   */
  readonly actor: {
    readonly type: string;
    readonly id: string;
    readonly name: string | null;
    readonly deleted: boolean;
  };

  /** What it was on, or `null`; the label of a deleted member's account is hidden (`deleted`). */
  readonly target: {
    readonly type: string;
    readonly id: string | null;
    readonly label: string | null;
    readonly deleted: boolean;
  } | null;

  /** The client address, or `null`. */
  readonly ipAddress: string | null;

  /** The values of the action, `previousOwnerName` hidden once that account is deleted. */
  readonly details: Readonly<Record<string, unknown>>;

  /** Whether the previous owner of a transfer is a deleted account. */
  readonly previousOwnerDeleted: boolean;
  // #endregion
}
