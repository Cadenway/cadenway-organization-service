import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/**
 * Constant COMPLETION_BUDGET_MS
 *
 * @description
 * How long one run keeps carrying out due deletions, on the monotonic clock of the process, well
 * within the time its job may run; the next tick continues.
 *
 * @type {number}
 */
const COMPLETION_BUDGET_MS: number = 60_000;

/**
 * Type Outcome
 *
 * @description
 * What one transaction of the final deletion did.
 */
type Outcome = 'completed' | 'skipped' | 'busy' | 'none';

/**
 * Class CompleteDueOrganizationDeletions
 *
 * @description
 * Carries out the deletions whose `deleteAt` has passed (`openapi/internal/organization-service.yaml`,
 * "Final deletion"), one system transaction each (a bounded exception of decision 9, filtered on
 * the claimed organization): it claims the earliest due deletion by locking its organization
 * (`FOR NO KEY UPDATE SKIP LOCKED`), tries the lifecycle lock of the organization without waiting
 * (a write in flight leaves it to the next tick), locks the deletion and checks it is still pending
 * and due (a cancellation that committed first wins), then ends it, moves the organization to `deleted` with
 * its last version and `deletionSequence`, appends `organization.deleted.v1` with the system actor
 * and writes the tombstone, dated by the event, with the durable erasure work. A crash before the
 * commit leaves the deletion pending for the next run; after it, nothing is lost: the tombstone,
 * the event and the erasure work committed together.
 */
export class CompleteDueOrganizationDeletions {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions of the module and the clock.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of each final deletion.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Carries out due deletions until none is left, the time budget is spent or the job is aborted.
   *
   * @param {AbortSignal} signal - The signal of the job, checked before each deletion.
   * @returns {Promise<number>} How many organizations were deleted for good.
   */
  public async execute(signal: AbortSignal): Promise<number> {
    const deadline: number = performance.now() + COMPLETION_BUDGET_MS;
    let completed: number = 0;
    while (performance.now() < deadline) {
      signal.throwIfAborted();
      const outcome: Outcome = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<Outcome> => this.completeNext(store),
      );
      if (outcome === 'none' || outcome === 'busy') {
        break;
      }
      if (outcome === 'completed') {
        completed += 1;
      }
    }
    return completed;
  }

  /**
   * Method completeNext
   *
   * @description
   * The work of one system transaction: the final deletion of the earliest due deletion.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @returns {Promise<Outcome>} `none` when nothing is due, `skipped` when the claimed deletion
   * ended meanwhile, `busy` when writes of the organization hold its lifecycle lock.
   */
  private async completeNext(store: OrganizationsStore): Promise<Outcome> {
    const claimed: OrganizationDeletion | null = await store.organizationDeletions.claimDue(
      this.clock.now(),
    );
    if (claimed === null) {
      return 'none';
    }
    const organizationId: string = claimed.snapshot.organizationId;
    // Without waiting: the row of the organization is held already, so a write holding the
    // lifecycle lock shared may wait on it; the next tick takes the deletion again.
    if (!(await store.organizationDeletions.tryLockTransitions(organizationId))) {
      return 'busy';
    }
    const organization: Organization | null =
      await store.organizations.findForChange(organizationId);
    const deletion: OrganizationDeletion | null = await store.organizationDeletions.findForUpdate(
      organizationId,
      claimed.id,
    );
    const now: Date = this.clock.now();
    if (organization === null || deletion?.isDueAt(now) !== true) {
      return 'skipped';
    }
    const completed: OrganizationDeletion = deletion.complete(now);
    const deleted: Organization = organization.completeDeletion();
    await store.organizationDeletions.update(completed);
    await store.organizations.update(deleted);
    const deletedAt: Date = await store.events.organizationDeleted(deleted, completed);
    await store.deletedOrganizations.record(
      {
        organizationId,
        deletionSequence: deleted.snapshot.deletionSequence,
        deletedAt,
        ownerUserId: deleted.snapshot.ownerUserId,
        name: deleted.snapshot.name,
      },
      completed.id,
    );
    return 'completed';
  }
  // #endregion
}
