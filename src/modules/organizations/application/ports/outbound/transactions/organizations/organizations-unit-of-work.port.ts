import type { Invitation } from '../../../../../domain/aggregates/invitation/invitation.aggregate.js';
import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { UnitOfWorkOptions } from '../../../../models/transactions/unit-of-work-options.model.js';

/**
 * Interface OrganizationsUnitOfWork
 *
 * @description
 * The transactions of the organizations module. A request with an organization runs in the tenant
 * transaction of that organization, under its row-level security. The work that has no
 * organization or crosses organizations runs in a system transaction, and every query of it names
 * the rows it means: these are the bounded exceptions listed in `MODULE.md`.
 */
export interface OrganizationsUnitOfWork {
  // #region Methods
  /**
   * Method runInRequestOrganization
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of the verified request context.
   * Unless `options.reachInactive`, an organization whose deletion is scheduled or done is refused
   * with `OrganizationInactiveError` before the work, which the use cases answer
   * `organization-not-found`: the access cut of the deletion.
   *
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {UnitOfWorkOptions} options - How the transaction is opened.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runInRequestOrganization<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
    options?: UnitOfWorkOptions,
  ): Promise<TResult>;

  /**
   * Method runInOrganizationOf
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a stored invitation, for an actor
   * outside any organization: the invitee answering it, as the contract requires ("in the tenant
   * transaction of that organization"). It takes the invitation itself, never an id a request could
   * carry, so no other use case can open a tenant transaction of an organization of its choosing.
   *
   * @param {Invitation} invitation - The stored invitation, already checked as addressed to the actor.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runInOrganizationOf<TResult>(
    invitation: Invitation,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult>;

  /**
   * Method runInOrganizationOfLink
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of an invitation link the digest of
   * a token located, for the account that joins with it. Like `runInOrganizationOf`, it takes the
   * stored link, never an id of the request; the work validates the link again under its lock.
   *
   * @param {InvitationLink} link - The located link.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runInOrganizationOfLink<TResult>(
    link: InvitationLink,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult>;

  /**
   * Method runInOrganizationOfTransfer
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a stored transfer of ownership,
   * for its proposed owner answering it. It takes the located transfer, never an id of the
   * request; the work locks and checks it again.
   *
   * @param {OwnershipTransfer} transfer - The located transfer.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runInOrganizationOfTransfer<TResult>(
    transfer: OwnershipTransfer,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult>;

  /**
   * Method runInOrganizationOfDeletion
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a located deletion, for its owner
   * cancelling it from outside the organization. It takes the located deletion, never an id of the
   * request; the work locks and checks it again.
   *
   * @param {OrganizationDeletion} deletion - The located deletion.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runInOrganizationOfDeletion<TResult>(
    deletion: OrganizationDeletion,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult>;

  /**
   * Method runAcrossOrganizations
   *
   * @description
   * Runs `work` in a system transaction, joining the current one when called inside it: the
   * creation of an organization, the reads across organizations of an actor, the projection of
   * the user directory and the removal of the memberships of a deleted account.
   *
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {UnitOfWorkOptions} options - How the transaction is opened.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  runAcrossOrganizations<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
    options?: UnitOfWorkOptions,
  ): Promise<TResult>;

  /**
   * Method timeoutOf
   *
   * @description
   * Which timeout of its transaction made the database cancel a statement of a unit of work that
   * rejected with `error` while the work ran, before any commit was asked for, so the transaction
   * is rolled back: `statement` (`statement_timeout`) or `idle` (the end of the session on
   * `idle_in_transaction_session_timeout`); or `lease` when the database refused the transaction,
   * at its COMMIT or before, because the record of a keyed batch came after its lease (a confirmed
   * rollback). `null` for anything else: an explicit cancel, another failure of the commit, whose
   * outcome may be unknown, or any other error.
   *
   * @param {unknown} error - What a unit of work rejected with.
   * @returns {'statement' | 'idle' | 'lease' | null} The timeout, or `null`.
   */
  timeoutOf(error: unknown): 'statement' | 'idle' | 'lease' | null;
  // #endregion
}
