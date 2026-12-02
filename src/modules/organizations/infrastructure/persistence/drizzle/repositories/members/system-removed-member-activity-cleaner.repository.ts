import type { SystemTransactionRunner } from '@cadenway/nest-common/database';

import { clearRemovedMemberActivity } from '../../../../../../../infrastructure/database/removed-member-activity.js';
import type { RemovedMemberActivityCleaner } from '../../../../../application/ports/outbound/persistence/members/removed-member-activity-cleaner.port.js';

/**
 * Class SystemRemovedMemberActivityCleaner
 *
 * @description
 * `RemovedMemberActivityCleaner` on the system runner of the application, with the statement the
 * migrator runs (`clearRemovedMemberActivity`): one implementation for both callers.
 */
export class SystemRemovedMemberActivityCleaner implements RemovedMemberActivityCleaner {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the system runner.
   *
   * @param {SystemTransactionRunner} system - The system transactions of the application role.
   * @constructor
   */
  public constructor(private readonly system: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * Method clear
   *
   * @description
   * Clears every removed membership that still holds a window.
   *
   * @param {AbortSignal} signal - Checked before each batch.
   * @returns {Promise<number>} The memberships cleared.
   */
  public clear(signal: AbortSignal): Promise<number> {
    return clearRemovedMemberActivity(this.system, undefined, signal);
  }
  // #endregion
}
