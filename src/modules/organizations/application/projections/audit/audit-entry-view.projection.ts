/**
 * One stored audit entry, as `AuditEntry` of `components/audit-log.yaml` answers it. The
 * category, the action and the types are open strings: a later release may have recorded values
 * this one does not know.
 */
export interface AuditEntryView {
  // #region Properties
  /** Id of the entry, a UUID v7. */
  readonly id: string;

  /**
   * When the action was committed, UTC ISO 8601 to the microsecond the log stores, without the
   * trailing zeros of the fraction (`2026-11-07T18:03:00Z`); also the sort key of a cursor.
   */
  readonly occurredAt: string;

  /** The group of the action. */
  readonly category: string;

  /** What happened. */
  readonly action: string;

  /** Who did it, with the name recorded then (`null` for the system and once deleted). */
  readonly actor: {
    readonly type: string;
    readonly id: string;
    readonly name: string | null;
  };

  /** What it was on, or `null`. */
  readonly target: {
    readonly type: string;
    readonly id: string | null;
    readonly label: string | null;
  } | null;

  /** The client address, or `null`. */
  readonly ipAddress: string | null;

  /** The values of the action, `previousOwnerName` included once resolved. */
  readonly details: Readonly<Record<string, unknown>>;
  // #endregion
}
