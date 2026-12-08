import { runWithOrganizationContext } from '@cadenway/nest-common';
import type {
  SystemTransactionRunner,
  TenantTransactionRunner,
  TransactionOptions,
  TransactionScope,
} from '@cadenway/nest-common/database';
import type { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';

import type { OrganizationsStore } from '../../../../../application/models/transactions/organizations-store.model.js';
import type { UnitOfWorkOptions } from '../../../../../application/models/transactions/unit-of-work-options.model.js';
import type { OrganizationsUnitOfWork } from '../../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { Invitation } from '../../../../../domain/aggregates/invitation/invitation.aggregate.js';
import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import { DrizzleInvitationLinkRepository } from '../../repositories/invitation-links/drizzle-invitation-link.repository.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { DrizzleOwnershipTransferRepository } from '../../repositories/ownership-transfers/drizzle-ownership-transfer.repository.js';
import { DrizzleRequestReplayRepository } from '../../repositories/replays/drizzle-request-replay.repository.js';
import { OutboxOrganizationEvents } from '../../../../messaging/outbox/organizations/outbox-organization-events.adapter.js';
import { DrizzleAuditLogRepository } from '../../repositories/audit/drizzle-audit-log.repository.js';
import { DrizzleAuditRecorder } from '../../repositories/audit/drizzle-audit-recorder.repository.js';
import { DrizzleSeatEntitlementRepository } from '../../repositories/billing/drizzle-seat-entitlement.repository.js';
import { DrizzleDirectoryRepository } from '../../repositories/directory/drizzle-directory.repository.js';
import { DrizzleInvitationBatchReplayRepository } from '../../repositories/invitations/drizzle-invitation-batch-replay.repository.js';
import { DrizzleOrganizationCreationReplayRepository } from '../../repositories/organizations/drizzle-organization-creation-replay.repository.js';
import { DrizzleInvitationEmailRepository } from '../../repositories/invitations/drizzle-invitation-email.repository.js';
import { DrizzleInvitationRepository } from '../../repositories/invitations/drizzle-invitation.repository.js';
import { DrizzleMemberRepository } from '../../repositories/members/drizzle-member.repository.js';
import { DrizzleOrganizationRepository } from '../../repositories/organizations/drizzle-organization.repository.js';
import { DrizzleDeletedOrganizationRepository } from '../../repositories/organization-deletions/drizzle-deleted-organization.repository.js';
import { DrizzleOrganizationDeletionRepository } from '../../repositories/organization-deletions/drizzle-organization-deletion.repository.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import {
  refuseInactiveOrganization,
  shareOrganizationLifecycle,
} from './organization-access.transaction.js';

/**
 * Type LifecycleAccess
 *
 * @description
 * What a tenant transaction does with the lifecycle of its organization before the work: `read`
 * refuses an inactive one without a lock (a read-only request), `write` takes the lifecycle lock
 * shared, then refuses an inactive one (a write of a request), `share` takes the lock without a
 * refusal (an acceptance from outside the organization, which answers its own code), `any` does
 * nothing (a deletion transition, which takes the lock exclusive itself, and the event handlers).
 */
type LifecycleAccess = 'read' | 'write' | 'share' | 'any';
import {
  connectionLossOf,
  isLeaseRefusal,
  timeoutCancellationOf,
} from '../../mappers/postgres/statement-cancelled.mapper.js';

/**
 * Interface TransactionRunner
 *
 * @description
 * What the tenant and the system runners of the kit share.
 */
interface TransactionRunner {
  // #region Methods
  /**
   * Method run
   *
   * @description
   * Runs work in a transaction of the runner, joining a compatible one.
   *
   * @param {(scope: TransactionScope) => Promise<TResult>} work - The work.
   * @param {TransactionOptions} options - How the transaction is opened.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  run<TResult>(
    work: (scope: TransactionScope) => Promise<TResult>,
    options?: TransactionOptions,
  ): Promise<TResult>;
  // #endregion
}

/**
 * Function carries
 *
 * @description
 * Whether `error` is `origin`, or wraps it in its `cause` chain, as a runner may.
 *
 * @param {Error} error - What the runner rejected with.
 * @param {unknown} origin - What the work of the last attempt threw, if anything.
 * @returns {boolean} `true` when `error` comes from `origin`.
 */
function carries(error: Error, origin: unknown): boolean {
  let current: unknown = error;
  for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current === origin) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/**
 * Class DrizzleOrganizationsUnitOfWork
 *
 * @description
 * `OrganizationsUnitOfWork` on the transaction runners of `@cadenway/nest-common/database`:
 *
 * - `runInRequestOrganization`: the tenant runner, which sets `app.organization_id` from the
 *   verified context of the request, so row-level security keeps every row of another organization
 *   out of reach;
 * - `runInOrganizationOf`: the tenant runner of the organization of a stored invitation the use
 *   case checked as addressed to the verified address of the actor, the one case of the module where
 *   the organization of the transaction is not the one of the request (the invitee belongs to none
 *   of the invitation yet); the context carries the actor of the request and that organization;
 * - `runAcrossOrganizations`: the system runner, for the bounded exceptions of `MODULE.md`, whose
 *   queries name their rows.
 *
 * Once a run that appended events resolves, the relay is woken so they leave now instead of at its
 * next poll; a run joined to an outer transaction (the deduplicator of a handler) resolves before it
 * commits, and the next poll publishes them.
 */
export class DrizzleOrganizationsUnitOfWork implements OrganizationsUnitOfWork {
  // #region Properties
  /**
   * Property tenant
   *
   * @description
   * The tenant transaction runner of the kit.
   *
   * @type {TenantTransactionRunner}
   * @readonly
   */
  private readonly tenant: TenantTransactionRunner;

  /**
   * Property system
   *
   * @description
   * The system transaction runner of the kit.
   *
   * @type {SystemTransactionRunner}
   * @readonly
   */
  private readonly system: SystemTransactionRunner;

  /**
   * Property outbox
   *
   * @description
   * The outbox writer of the kit.
   *
   * @type {OutboxWriter}
   * @readonly
   */
  private readonly outbox: OutboxWriter;

  /**
   * Property relay
   *
   * @description
   * The outbox relay, woken after a commit that appended events.
   *
   * @type {OutboxRelay}
   * @readonly
   */
  private readonly relay: OutboxRelay;

  /**
   * Property cancellations
   *
   * @description
   * The errors that rejected a unit of work on a statement the server cancelled on a timeout of
   * the transaction before any commit, with that timeout, held weakly so they go with the request
   * that caught them.
   *
   * @type {WeakMap<object, 'statement' | 'idle' | 'lease'>}
   * @readonly
   */
  private readonly cancellations: WeakMap<object, 'statement' | 'idle' | 'lease'> = new WeakMap<
    object,
    'statement' | 'idle' | 'lease'
  >();
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the runners and the outbox of the kit.
   *
   * @param {TenantTransactionRunner} tenant - The tenant transaction runner.
   * @param {SystemTransactionRunner} system - The system transaction runner.
   * @param {OutboxWriter} outbox - The outbox writer.
   * @param {OutboxRelay} relay - The outbox relay.
   * @constructor
   */
  public constructor(
    tenant: TenantTransactionRunner,
    system: SystemTransactionRunner,
    outbox: OutboxWriter,
    relay: OutboxRelay,
  ) {
    this.tenant = tenant;
    this.system = system;
    this.outbox = outbox;
    this.relay = relay;
  }
  // #endregion

  // #region Methods
  /**
   * Method timeoutOf
   *
   * @description
   * Which timeout of the transaction made the server cancel a statement of a unit of work of this
   * instance that rejected with `error`, before any commit (`runWith`).
   *
   * @param {unknown} error - What a unit of work rejected with.
   * @returns {'statement' | 'idle' | 'lease' | null} The timeout, or `null`.
   */
  public timeoutOf(error: unknown): 'statement' | 'idle' | 'lease' | null {
    return typeof error === 'object' && error !== null
      ? (this.cancellations.get(error) ?? null)
      : null;
  }

  /**
   * Method runInRequestOrganization
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of the request, after the access
   * cut of the deletion unless `options.reachInactive`: a write first holds the lifecycle lock
   * shared, a read-only transaction reads the lifecycle without it.
   *
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {UnitOfWorkOptions} options - How the transaction is opened.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   * @throws {OrganizationInactiveError} For an organization whose deletion is scheduled or done.
   */
  public runInRequestOrganization<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
    options: UnitOfWorkOptions = {},
  ): Promise<TResult> {
    const { reachInactive, ...opening } = options;
    const access: LifecycleAccess =
      reachInactive === true ? 'any' : opening.readOnly === true ? 'read' : 'write';
    return this.runWith(this.tenant, work, opening, access);
  }

  /**
   * Method runInOrganizationOf
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a stored invitation, for the
   * actor of the request.
   *
   * @param {Invitation} invitation - The stored invitation.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  public runInOrganizationOf<TResult>(
    invitation: Invitation,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runInStoredOrganization(
      invitation.snapshot.organizationId,
      actorUserId,
      work,
      'share',
    );
  }

  /**
   * Method runInOrganizationOfLink
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a located invitation link, for
   * the actor of the request.
   *
   * @param {InvitationLink} link - The located link.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  public runInOrganizationOfLink<TResult>(
    link: InvitationLink,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runInStoredOrganization(link.snapshot.organizationId, actorUserId, work, 'share');
  }

  /**
   * Method runInOrganizationOfTransfer
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a located transfer of ownership,
   * for the actor of the request.
   *
   * @param {OwnershipTransfer} transfer - The located transfer.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  public runInOrganizationOfTransfer<TResult>(
    transfer: OwnershipTransfer,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runInStoredOrganization(
      transfer.snapshot.organizationId,
      actorUserId,
      work,
      'share',
    );
  }

  /**
   * Method runInOrganizationOfDeletion
   *
   * @description
   * Runs `work` in the tenant transaction of the organization of a located deletion, for the
   * actor of the request.
   *
   * @param {OrganizationDeletion} deletion - The located deletion.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  public runInOrganizationOfDeletion<TResult>(
    deletion: OrganizationDeletion,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runInStoredOrganization(deletion.snapshot.organizationId, actorUserId, work, 'any');
  }

  /**
   * Method runInStoredOrganization
   *
   * @description
   * Runs `work` in the tenant transaction of an organization read from a stored row, never from
   * the request, with the actor of the request and no role nor scope.
   *
   * @param {string} organizationId - The organization of the stored row.
   * @param {string} actorUserId - The verified actor of the request.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {LifecycleAccess} access - `share` for an acceptance, `any` for a cancellation of the
   * deletion, which takes the lifecycle lock exclusive itself.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  private runInStoredOrganization<TResult>(
    organizationId: string,
    actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
    access: LifecycleAccess,
  ): Promise<TResult> {
    return runWithOrganizationContext(
      {
        organizationId,
        actor: { type: 'user', id: actorUserId },
        role: null,
        scopes: [],
      },
      (): Promise<TResult> => this.runWith(this.tenant, work, {}, access),
    );
  }

  /**
   * Method runAcrossOrganizations
   *
   * @description
   * Runs `work` in a system transaction, joining the current one when called inside it.
   *
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {UnitOfWorkOptions} options - How the transaction is opened.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  public runAcrossOrganizations<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
    options: UnitOfWorkOptions = {},
  ): Promise<TResult> {
    return this.runWith(this.system, work, options);
  }

  /**
   * Method runWith
   *
   * @description
   * Runs `work` with the store of one transaction of a runner, then wakes the relay when the work
   * appended events. A statement of the work that the server cancelled on a timeout of the
   * transaction (`57014` on a `statement_timeout`, `25P03`) is remembered for `timeoutOf`: it
   * failed the work before any commit was asked for, so the transaction is rolled back. An
   * explicit cancel, a failure of the commit itself, whose outcome may be unknown, and every other
   * error pass through unremembered. Every error passes through unchanged.
   *
   * @param {TransactionRunner} runner - The runner.
   * @param {(store: OrganizationsStore) => Promise<TResult>} work - The unit of work.
   * @param {UnitOfWorkOptions} options - How the transaction is opened.
   * @param {LifecycleAccess} access - What a tenant transaction does with the lifecycle of its
   * organization before the work (`LifecycleAccess`); ignored by a system transaction.
   * @returns {Promise<TResult>} What the work resolved with, once committed.
   */
  private async runWith<TResult>(
    runner: TransactionRunner,
    work: (store: OrganizationsStore) => Promise<TResult>,
    options: UnitOfWorkOptions,
    access: LifecycleAccess = 'any',
  ): Promise<TResult> {
    const appends: { count: number } = { count: 0 };
    // The error the work of an attempt threw, before any commit was asked for: only that very error
    // is known to have come from a statement of the work, and a cancellation of it to have rolled
    // the transaction back. An error of another attempt, of the runner's setup of a retry or of the
    // commit is never it, whatever an earlier attempt threw.
    //
    // Whether the work of the last attempt the runner entered resolved: the rejection that follows
    // then comes from that attempt's COMMIT step. A retry after it would need that COMMIT to fail
    // with a retryable `40001` or `40P01`, which a READ COMMITTED transaction (the isolation the
    // kit opens by default, and the only one this is accepted for) does not raise at COMMIT: its
    // only deferred check here, the lease trigger, takes no lock.
    const attempt: { workError: unknown; resolved: boolean } = {
      workError: undefined,
      resolved: false,
    };
    let result: TResult;
    try {
      result = await runner.run(async (transaction: TransactionScope): Promise<TResult> => {
        attempt.resolved = false;
        try {
          if (transaction.kind === 'tenant' && transaction.organizationId !== null) {
            if (access === 'read' || access === 'write') {
              await refuseInactiveOrganization(transaction, access === 'write');
            } else if (access === 'share') {
              await shareOrganizationLifecycle(transaction, transaction.organizationId);
            }
          }
          const done: TResult = await work({
            organizations: new DrizzleOrganizationRepository(transaction.db),
            members: new DrizzleMemberRepository(transaction.db),
            seatEntitlements: new DrizzleSeatEntitlementRepository(transaction.db),
            invitations: new DrizzleInvitationRepository(transaction.db),
            invitationEmails: new DrizzleInvitationEmailRepository(transaction.db),
            invitationBatchReplays: new DrizzleInvitationBatchReplayRepository(transaction.db),
            organizationCreationReplays: new DrizzleOrganizationCreationReplayRepository(
              transaction.db,
            ),
            directory: new DrizzleDirectoryRepository(transaction.db),
            audit: new DrizzleAuditRecorder(transaction.db),
            auditLog: new DrizzleAuditLogRepository(transaction.db),
            invitationLinks: new DrizzleInvitationLinkRepository(transaction.db),
            requestReplays: new DrizzleRequestReplayRepository(transaction.db),
            ownershipTransfers: new DrizzleOwnershipTransferRepository(transaction.db),
            organizationDeletions: new DrizzleOrganizationDeletionRepository(transaction.db),
            deletedOrganizations: new DrizzleDeletedOrganizationRepository(transaction.db),
            events: new OutboxOrganizationEvents(transaction, this.outbox, (): void => {
              appends.count += 1;
            }),
          });
          attempt.resolved = true;
          return done;
        } catch (error) {
          attempt.workError = error;
          throw error;
        }
      }, options);
    } catch (error) {
      const timeout: 'statement' | 'idle' | null = timeoutCancellationOf(error);
      if (timeout !== null && error instanceof Error && carries(error, attempt.workError)) {
        this.cancellations.set(error, timeout);
      } else if (
        attempt.resolved &&
        options.isolationLevel === undefined &&
        error instanceof Error &&
        connectionLossOf(error)?.phase === 'before-commit' &&
        timeout === 'idle'
      ) {
        // The work resolved, and the server ended its session on its idle timeout before COMMIT
        // was sent: the transaction is rolled back, as the loss's phase confirms.
        this.cancellations.set(error, 'idle');
      } else if (error instanceof Error && isLeaseRefusal(error)) {
        // The deferred trigger refused the transaction, at its COMMIT or earlier: the server
        // rolled it back, a confirmed outcome whatever the phase.
        this.cancellations.set(error, 'lease');
      }
      throw error;
    }
    if (appends.count > 0) {
      this.relay.wake();
    }
    return result;
  }
  // #endregion
}
