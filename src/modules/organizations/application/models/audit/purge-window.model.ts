import type { DueOrganization } from './due-organization.model.js';

/** The organizations one run of the audit purge examined, after its cursor. */
export interface PurgeWindow {
  // #region Properties
  /** Those of them with work for the purge, in id order. */
  readonly due: readonly DueOrganization[];

  /** The last organization examined, or `null` when none was. */
  readonly lastExamined: string | null;

  /** Whether the window reached the last organization, so the next run starts from the first. */
  readonly reachedEnd: boolean;
  // #endregion
}
