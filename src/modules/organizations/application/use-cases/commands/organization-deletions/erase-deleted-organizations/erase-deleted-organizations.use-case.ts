import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Constant ERASURE_BATCH
 *
 * @description
 * The most rows one system transaction of the erasure deletes.
 *
 * @type {number}
 */
const ERASURE_BATCH: number = 1_000;

/**
 * Constant ERASURE_LEASE_SECONDS
 *
 * @description
 * How long a run holds the erasure of one organization before another run may resume it: longer
 * than the budget of a run, so two runs never erase the same organization at once.
 *
 * @type {number}
 */
const ERASURE_LEASE_SECONDS: number = 180;

/**
 * Constant ERASURE_BUDGET_MS
 *
 * @description
 * How long one run keeps erasing, on the monotonic clock of the process; the next tick, or the
 * run that takes the lapsed lease, continues where it stopped.
 *
 * @type {number}
 */
const ERASURE_BUDGET_MS: number = 60_000;

/**
 * Class EraseDeletedOrganizations
 *
 * @description
 * Erases the rows of the organizations deleted for good from the durable erasure work their final
 * deletion recorded: the audit log, the replay records, the transfers, the invitations and their
 * emails, the invitation batches and link, the logo reservations, the seat projection, the
 * memberships, the deletions, the keyed requests and versions of the kit, then the organization
 * itself, which frees its address. Each batch is a bounded system transaction of at most 1,000
 * deletes (a bounded exception of decision 9, filtered on the organization); deleting again what
 * a crashed run already deleted is harmless, so the erasure resumes from its lease after a
 * restart. It emits no event: `organization.deleted.v1` was the last one. The tombstone stays.
 */
export class EraseDeletedOrganizations {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions of the module.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @constructor
   */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Erases organizations until none waits, the time budget is spent or the job is aborted.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each batch.
   * @returns {Promise<number>} How many organizations were erased completely.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    const deadline: number = performance.now() + ERASURE_BUDGET_MS;
    let erased: number = 0;
    while (performance.now() < deadline) {
      signal.throwIfAborted();
      const organizationId: string | null = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<string | null> =>
          store.deletedOrganizations.claimErasure(ERASURE_LEASE_SECONDS),
      );
      if (organizationId === null) {
        break;
      }
      if (await this.erase(organizationId, deadline, signal)) {
        erased += 1;
      }
    }
    return erased;
  }

  /**
   * Method erase
   *
   * @description
   * Deletes the rows of one organization batch after batch, then marks its erasure done.
   *
   * @param {string} organizationId - The claimed organization.
   * @param {number} deadline - When the run stops, on the monotonic clock.
   * @param {AbortSignal} signal - The signal of the job.
   * @returns {Promise<boolean>} Whether the erasure finished in this run.
   */
  private async erase(
    organizationId: string,
    deadline: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    while (performance.now() < deadline) {
      signal.throwIfAborted();
      const deleted: number = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<number> =>
          store.deletedOrganizations.eraseBatch(organizationId, ERASURE_BATCH),
      );
      if (deleted === 0) {
        await this.unitOfWork.runAcrossOrganizations((store: OrganizationsStore): Promise<void> =>
          store.deletedOrganizations.completeErasure(organizationId),
        );
        return true;
      }
    }
    return false;
  }
  // #endregion
}
