import { OrganizationDeletionNotPendingError } from '../../errors/organization-deletions/organization-deletion-not-pending.error.js';
import { RoleForbiddenError } from '../../errors/members/role-forbidden.error.js';
import type { OrganizationDeletionDraft } from '../../value-objects/organization-deletions/organization-deletion-draft.value-object.js';
import type { OrganizationDeletionState } from '../../value-objects/organization-deletions/organization-deletion-state.value-object.js';
import type { Member } from '../member/member.aggregate.js';

/**
 * Constant GRACE_MS
 *
 * @description
 * How long the owner may cancel a deletion: 30 days ("Restauration possible pendant 30 jours, puis
 * suppression définitive.", `openapi/public/organizations.yaml`).
 *
 * @type {number}
 */
const GRACE_MS: number = 30 * 86_400_000;

/**
 * Class OrganizationDeletion
 *
 * @description
 * The deletion of an organization its owner scheduled ("Supprimer l'organisation",
 * `openapi/public/organizations.yaml`, "Deletion of an organization"): pending 30 days, during
 * which the owner alone may cancel it, then carried out at `deleteAt`, when nothing can stop it
 * any more. A cancellation and the final deletion serialize on the stored row: whichever commits
 * first wins.
 */
export class OrganizationDeletion {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * The stored deletion.
   *
   * @type {OrganizationDeletionState}
   * @readonly
   */
  private readonly state: OrganizationDeletionState;

  /**
   * Property id
   *
   * @description
   * Id of the deletion, the `deletionId` of its events.
   *
   * @type {string}
   */
  public get id(): string {
    return this.state.id;
  }

  /**
   * Property snapshot
   *
   * @description
   * The stored deletion.
   *
   * @type {OrganizationDeletionState}
   */
  public get snapshot(): OrganizationDeletionState {
    return this.state;
  }
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Keeps a stored deletion.
   *
   * @param {OrganizationDeletionState} state - The stored deletion.
   * @constructor
   */
  private constructor(state: OrganizationDeletionState) {
    this.state = state;
  }
  // #endregion

  // #region Methods
  /**
   * Method schedule
   *
   * @description
   * A new deletion of the organization of the owner, due 30 days after `now`.
   *
   * @param {Member} owner - The active membership of the person who schedules it.
   * @param {Date} now - When it is scheduled.
   * @returns {OrganizationDeletionDraft} The deletion to store.
   * @throws {RoleForbiddenError} When that person is not the owner.
   */
  public static schedule(owner: Member, now: Date): OrganizationDeletionDraft {
    if (owner.role !== 'owner') {
      throw new RoleForbiddenError();
    }
    return {
      organizationId: owner.snapshot.organizationId,
      ownerUserId: owner.userId,
      status: 'pending',
      scheduledAt: now,
      deleteAt: new Date(now.getTime() + GRACE_MS),
      endedAt: null,
    };
  }

  /**
   * Method restore
   *
   * @description
   * Rebuilds a stored deletion.
   *
   * @param {OrganizationDeletionState} state - The stored deletion.
   * @returns {OrganizationDeletion} The deletion.
   */
  public static restore(state: OrganizationDeletionState): OrganizationDeletion {
    return new OrganizationDeletion(state);
  }

  /**
   * Method isCancellableAt
   *
   * @description
   * Whether the owner may still cancel it: pending and `deleteAt` not reached.
   *
   * @param {Date} now - The instant.
   * @returns {boolean} `true` when cancellable.
   */
  public isCancellableAt(now: Date): boolean {
    return this.state.status === 'pending' && now.getTime() < this.state.deleteAt.getTime();
  }

  /**
   * Method isDueAt
   *
   * @description
   * Whether the final deletion must happen: pending and `deleteAt` reached.
   *
   * @param {Date} now - The instant.
   * @returns {boolean} `true` when due.
   */
  public isDueAt(now: Date): boolean {
    return this.state.status === 'pending' && now.getTime() >= this.state.deleteAt.getTime();
  }

  /**
   * Method cancel
   *
   * @description
   * The deletion once its owner cancelled it, before `deleteAt`.
   *
   * @param {string} actorUserId - The person who cancels it.
   * @param {Date} now - When.
   * @returns {OrganizationDeletion} The cancelled deletion.
   * @throws {OrganizationDeletionNotPendingError} When it is not cancellable any more, or the
   * person is not its owner (the same `404`, decision 9).
   */
  public cancel(actorUserId: string, now: Date): OrganizationDeletion {
    if (
      !this.isCancellableAt(now) ||
      this.state.ownerUserId.toLowerCase() !== actorUserId.toLowerCase()
    ) {
      throw new OrganizationDeletionNotPendingError();
    }
    return new OrganizationDeletion({ ...this.state, status: 'cancelled', endedAt: now });
  }

  /**
   * Method complete
   *
   * @description
   * The deletion once carried out, at or after `deleteAt`.
   *
   * @param {Date} now - When.
   * @returns {OrganizationDeletion} The completed deletion.
   * @throws {OrganizationDeletionNotPendingError} When it is not due.
   */
  public complete(now: Date): OrganizationDeletion {
    if (!this.isDueAt(now)) {
      throw new OrganizationDeletionNotPendingError();
    }
    return new OrganizationDeletion({ ...this.state, status: 'completed', endedAt: now });
  }
  // #endregion
}
