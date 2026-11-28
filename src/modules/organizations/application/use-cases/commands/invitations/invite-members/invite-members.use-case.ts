import { Invitation } from '../../../../../domain/aggregates/invitation/invitation.aggregate.js';
import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { distinctAddresses } from '../../../../../domain/policies/invitations/invitation-batch.policy.js';
import {
  assertKeyedInvitationBatchAvailable,
  isKeyedInvitationBatchAvailable,
  verifiedKeyedInvitationBatchUsage,
} from '../../../../../domain/policies/invitations/keyed-invitation-batch-budget.policy.js';
import {
  assertInvitationBatchAvailable,
  invitationEmailWindowStart,
} from '../../../../../domain/policies/invitations/invitation-email-allowance.policy.js';
import { InvitationBatchKeyReusedError } from '../../../../../domain/errors/invitations/invitation-batch-key-reused.error.js';
import { InvitationKeyedBatchLimitReachedError } from '../../../../../domain/errors/invitations/invitation-keyed-batch-limit-reached.error.js';
import { assertManagesOrganization } from '../../../../../domain/policies/members/member-permissions.policy.js';
import type { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import { InvitationBatchRequest } from '../../../../../domain/value-objects/invitations/invitation-batch-request.value-object.js';
import type { InvitationEmailUsage } from '../../../../../domain/value-objects/invitations/invitation-email-usage.value-object.js';
import type { KeyedInvitationBatchUsage } from '../../../../../domain/value-objects/invitations/keyed-invitation-batch-usage.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { InvitationBatchReplayKey } from '../../../../models/invitations/invitation-batch-replay-key.model.js';
import type { InvitationMail } from '../../../../models/invitations/invitation-mail.model.js';
import type { StoredInvitationBatch } from '../../../../models/invitations/stored-invitation-batch.model.js';
import { KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS } from '../../../../models/invitations/admission-pacing.model.js';
import type { AdmissionPacing } from '../../../../models/invitations/admission-pacing.model.js';
import { KeyedInvitationBatchAdmissionBusyError } from '../../../../models/invitations/keyed-invitation-batch-admission-busy.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationOutcome } from '../../../../projections/invitations/invitation-outcome.projection.js';
import { senderNameOf } from '../../../../services/invitations/sender-name.service.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import type { InviteMembersInput } from './invite-members.input.js';
import type { InviteMembersOutput } from './invite-members.output.js';

/**
 * Interface KeyedBatch
 *
 * @description
 * A batch sent with an `Idempotency-Key`: its scoped key, its canonical form, its distinct
 * addresses and the instant of the sending.
 */
interface KeyedBatch {
  // #region Properties
  /** The key, scoped to the organization and the actor. */
  readonly key: InvitationBatchReplayKey;

  /** The canonical batch, whose fingerprint the key holds. */
  readonly request: InvitationBatchRequest;

  /** The distinct addresses, in order. */
  readonly addresses: readonly EmailAddress[];

  /** When the batch is sent. */
  readonly now: Date;
  // #endregion
}

/**
 * Type Reservation
 *
 * @description
 * What the first transaction of a keyed batch settles: the outcome a live record replays, the id
 * of the lease it reserved, a refusal of the admission, thrown once that transaction committed, or
 * `busy` when another admission of the organization held its lock, to try again outside any
 * transaction.
 *
 * @type {InviteMembersOutput | string | { readonly refusal: OrganizationRefusal } | { readonly busy: true }}
 */
type Reservation =
  | InviteMembersOutput
  | string
  | { readonly refusal: OrganizationRefusal }
  | { readonly busy: true; readonly limited?: OrganizationRefusal };

/**
 * Type Admission
 *
 * @description
 * What the admission of a key settles: the answer of a row of the key, `null` once a place is
 * left, `busy` while another admission holds the lock, or `uncertain` with the refusal to answer
 * when the budget is full only with reservations past their lease counted, whose batch may not run
 * any more: the request tries again, and answers that refusal if the bounded wait runs out.
 *
 * @type {InviteMembersOutput | null | 'busy' | { readonly uncertain: InvitationKeyedBatchLimitReachedError }}
 */
type Admission =
  | InviteMembersOutput
  | null
  | 'busy'
  | { readonly uncertain: InvitationKeyedBatchLimitReachedError };

/**
 * Constant SYSTEM_PACING
 *
 * @description
 * The pacing of the service: the timers and the random numbers of the runtime.
 *
 * @type {AdmissionPacing}
 */
const SYSTEM_PACING: AdmissionPacing = {
  waitMs: KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS,
  pause: (milliseconds: number): Promise<void> =>
    new Promise((resolve: () => void) => {
      setTimeout(resolve, milliseconds);
    }),
  jitter: (): number => Math.random(),
};

/**
 * Function admissionPauseOf
 *
 * @description
 * The pause before the next attempt at the admission lock: exponential from 25 ms, capped at
 * 200 ms, drawn in its upper half so that concurrent requests spread out.
 *
 * @param {number} attempt - The attempt that just failed, from `1`.
 * @param {number} jitter - A number in [0, 1).
 * @returns {number} The pause, in milliseconds.
 */
function admissionPauseOf(attempt: number, jitter: number): number {
  const ceiling: number = Math.min(25 * 2 ** (attempt - 1), 200);
  return ceiling / 2 + (jitter * ceiling) / 2;
}

/**
 * Interface PlannedAddress
 *
 * @description
 * An address of the batch before anything is written: its outcome when it is a member or already
 * invited, `null` when it would be invited and needs an invitation email.
 */
interface PlannedAddress {
  // #region Properties
  /**
   * Property address
   *
   * @description
   * The address.
   *
   * @type {EmailAddress}
   * @readonly
   */
  readonly address: EmailAddress;

  /**
   * Property decided
   *
   * @description
   * `already-member` or `already-invited`, or `null` for an address to invite.
   *
   * @type {InvitationOutcome | null}
   * @readonly
   */
  readonly decided: InvitationOutcome | null;
  // #endregion
}

/**
 * Class InviteMembers
 *
 * @description
 * Invites a batch of addresses with one role to the organization of the request
 * (`POST /internal/v1/invitations`) in its tenant transaction. The owner and the admins invite
 * (`role-forbidden` otherwise). The batch is never refused as a whole for one address: each
 * distinct address, in its order, is `already-member` when it is the address of an active member,
 * `already-invited` with the pending invitation when it has one (expired included), and `invited`
 * otherwise (decision 5 of P2b). Each invitation, its entry in the ledger of invitation emails and
 * its `invitation.issued.v1` commit together.
 *
 * Once the role is accepted, the ledger of the organization is locked for the transaction and the
 * batch is refused as a whole with `invitation-daily-limit-reached` when its addresses to invite
 * need more invitation emails than remain of the 100 of the last 24 hours: nothing is written,
 * sent or emitted (decision 1 of the P2b security follow-ups). A batch that invites nobody is never
 * refused.
 *
 * With an `Idempotency-Key` (scoped to the organization, the actor and this operation), the key is
 * settled first, in a short transaction of its own, once the authorization and the organization
 * are checked as for a fresh batch: a live record replays for an equivalent batch (the actor's role
 * read again in the snapshot of the record, without any lock), without writing, sending or
 * emitting; a live reservation answers `idempotency-request-in-progress` to the same batch; either
 * answers `idempotency-key-reused` to another batch. A free key is reserved under a lease and the
 * reservation commits, so the first batch that reserves a key is the only one that can run with
 * it. The batch then runs as without a key and turns the reservation into its record last, in the
 * same transaction: the invitations, their ledger entries, their `invitation.issued.v1` and the
 * record commit together, and a refusal (a 429 included) or a failure records nothing and deletes
 * the reservation.
 *
 * A key without a live row is reserved only while the organization holds fewer keyed batches than
 * its replay record budget, its live records plus its reservations under a live lease: the check
 * and the reservation are one step, serialized per organization, after the replay lookup and
 * before the daily allowances. A full budget answers `invitation-keyed-batch-limit-reached` and
 * reserves, writes, sends and emits nothing. A batch without a key never counts.
 */
export class InviteMembers {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transactions of the module.
   *
   * @type {OrganizationsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: OrganizationsUnitOfWork;

  /**
   * Property clock
   *
   * @description
   * The time of the sending.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /**
   * Property budget
   *
   * @description
   * The replay record budget of an organization, how many keyed batches it holds at once, or
   * `null` while it is not enforced (`INVITATION_BATCH_BUDGET_ENFORCED`): keyed batches then take
   * no budget lock, count nothing and never answer `invitation-keyed-batch-limit-reached`.
   *
   * @type {number | null}
   * @readonly
   */
  private readonly budget: number | null;

  /**
   * Property pacing
   *
   * @description
   * How a keyed batch waits for the admission lock of its organization between attempts.
   *
   * @type {AdmissionPacing}
   * @readonly
   */
  private readonly pacing: AdmissionPacing;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the batch and the replay record budget.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the sending.
   * @param {number | null} budget - The replay record budget, or `null` (the default) while it is not
   * enforced.
   * @param {AdmissionPacing} pacing - How a keyed batch waits for the admission lock.
   * @constructor
   */
  public constructor(
    unitOfWork: OrganizationsUnitOfWork,
    clock: Clock,
    budget: number | null = null,
    pacing: AdmissionPacing = SYSTEM_PACING,
  ) {
    this.unitOfWork = unitOfWork;
    this.clock = clock;
    this.budget = budget;
    this.pacing = pacing;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Invites the batch.
   *
   * @param {InviteMembersInput} input - The actor, the organization, the addresses and the role.
   * @returns {Promise<InviteMembersOutput>} The outcome of each distinct address.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`,
   * `invitation-daily-limit-reached`, `invitation-keyed-batch-limit-reached`,
   * `idempotency-key-reused` or
   * `idempotency-request-in-progress`.
   */
  public async execute(input: InviteMembersInput): Promise<InviteMembersOutput> {
    const now: Date = this.clock.now();
    try {
      const addresses: EmailAddress[] = distinctAddresses(input.emails);
      if (input.idempotencyKey === undefined) {
        return await this.unitOfWork.runInRequestOrganization(
          async (store: OrganizationsStore): Promise<InviteMembersOutput> =>
            InviteMembers.issue(store, input, {
              organization: await InviteMembers.authorize(store, input),
              addresses,
              now,
            }),
        );
      }
      return await this.keyed(input, {
        key: {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          key: input.idempotencyKey,
        },
        request: InvitationBatchRequest.of(addresses, input.role),
        addresses,
        now,
      });
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method keyed
   *
   * @description
   * Runs a keyed batch in two transactions. The first, short, settles the key: it replays a live
   * record or refuses a live reservation, or reserves the key under a lease and commits. The second
   * runs the batch and turns the reservation into its record, together with the invitations. A
   * batch that fails or is refused (a 429 included) deletes its reservation afterwards, best
   * effort, so the key runs again at once; the lease frees it otherwise.
   *
   * @param {InviteMembersInput} input - The batch.
   * @param {KeyedBatch} batch - The scoped key, the canonical batch, the distinct addresses and the
   * instant.
   * @returns {Promise<InviteMembersOutput>} The outcome, replayed or fresh.
   * @throws {OrganizationRefusal} `idempotency-request-in-progress`, `role-forbidden`,
   * `organization-not-found`, `invitation-keyed-batch-limit-reached` or
   * `invitation-daily-limit-reached`.
   * @throws {InvitationBatchKeyReusedError} For a batch that is not the one that holds the key.
   */
  private async keyed(input: InviteMembersInput, batch: KeyedBatch): Promise<InviteMembersOutput> {
    const { key, request, addresses, now } = batch;
    const settled: Exclude<Reservation, { readonly busy: true }> = await this.settleKey(
      input,
      batch,
    );
    if (typeof settled !== 'string') {
      if ('refusal' in settled) {
        throw settled.refusal;
      }
      return settled;
    }
    const leaseId: string = settled;
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<InviteMembersOutput> => {
          // Hold the reservation for the whole batch: past its lease, nobody may take it over.
          if (!(await store.invitationBatchReplays.renew(key, leaseId))) {
            throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
          }
          const output: InviteMembersOutput = await InviteMembers.issue(store, input, {
            organization: await InviteMembers.authorize(store, input),
            addresses,
            now,
          });
          if (
            !(await store.invitationBatchReplays.complete(key, leaseId, {
              request,
              invitations: output.invitations,
            }))
          ) {
            // The lease ran out and another request took the key over: this batch rolls back.
            throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
          }
          return output;
        },
      );
    } catch (error) {
      await this.release(key, leaseId);
      throw error;
    }
  }

  /**
   * Method settleKey
   *
   * @description
   * Runs the first transaction of a keyed batch until it settles the key. When another admission
   * of the organization holds its lock, the transaction ends at once, giving its pooled connection
   * back, and the request tries again after a jittered pause, outside any transaction, while the
   * planned pauses stay within `AdmissionPacing.waitMs`; beyond it, the request fails.
   *
   * @param {InviteMembersInput} input - The batch.
   * @param {KeyedBatch} batch - The scoped key, the canonical batch, the distinct addresses and the
   * instant.
   * @returns {Promise<Exclude<Reservation, { readonly busy: true }>>} What the transaction settled.
   * @throws {KeyedInvitationBatchAdmissionBusyError} When the lock stayed taken.
   */
  private async settleKey(
    input: InviteMembersInput,
    batch: KeyedBatch,
  ): Promise<Exclude<Reservation, { readonly busy: true }>> {
    let waited = 0;
    for (let attempt = 1; ; attempt += 1) {
      const settled: Reservation = await this.unitOfWork.runInRequestOrganization(
        (store: OrganizationsStore): Promise<Reservation> =>
          InviteMembers.reserve(store, input, batch, this.budget),
      );
      if (typeof settled === 'string' || !('busy' in settled)) {
        return settled;
      }
      const pause: number = admissionPauseOf(attempt, this.pacing.jitter());
      if (waited + pause > this.pacing.waitMs) {
        if (settled.limited !== undefined) {
          // Still full with reservations past their lease counted: the budget refusal, with the
          // expiry of the stored outcomes, is the best answer the wait leaves.
          return { refusal: settled.limited };
        }
        throw new KeyedInvitationBatchAdmissionBusyError(batch.key.organizationId, attempt);
      }
      waited += pause;
      await this.pacing.pause(pause);
    }
  }

  /**
   * Method release
   *
   * @description
   * Deletes the reservation of a batch that did not commit, in a transaction of its own; a failure
   * is left to the lease, which frees the key once it runs out.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease of the batch.
   * @returns {Promise<void>} Resolves once deleted, or once given up.
   */
  private async release(key: InvitationBatchReplayKey, leaseId: string): Promise<void> {
    try {
      await this.unitOfWork.runInRequestOrganization((store: OrganizationsStore): Promise<void> =>
        store.invitationBatchReplays.release(key, leaseId),
      );
    } catch {
      // The lease of `INVITATION_BATCH_LEASE_MS` frees the key.
    }
  }

  /**
   * Method authorize
   *
   * @description
   * Checks that the actor is an owner or an admin of the organization of the request, and loads it.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {InviteMembersInput} input - The batch.
   * @returns {Promise<Organization>} The organization.
   * @throws {OrganizationRefusal} `organization-not-found` or `role-forbidden`.
   */
  private static async authorize(
    store: OrganizationsStore,
    input: InviteMembersInput,
  ): Promise<Organization> {
    const actor: Member = await requireActorMembership(
      store,
      input.organizationId,
      input.actorUserId,
    );
    assertManagesOrganization(actor.role);
    const organization: Organization | null = await store.organizations.find(input.organizationId);
    if (organization === null) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    return organization;
  }

  /**
   * Method reserve
   *
   * @description
   * The first transaction of a keyed batch: once the actor and the organization are found, settles
   * the key from its live reservation or record, or reserves it. When the key is not free for the
   * reservation (another request reserves it at that moment, or a transaction holds its expired
   * row), the request is settled from a live row if one is committed by then, and otherwise answers
   * the retryable `idempotency-request-in-progress`, whatever the body: an expired reservation's
   * fingerprint never decides a terminal `idempotency-key-reused`. A key without a live row is
   * reserved only within the replay record budget of the organization (`admit`). Nothing waits on
   * a batch.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {InviteMembersInput} input - The batch.
   * @param {KeyedBatch} batch - The scoped key and the canonical batch.
   * @param {number | null} budget - The replay record budget of the organization, `null` while it is
   * not enforced.
   * @returns {Promise<Reservation>} The replayed outcome, the id of the lease, or a refusal to answer
   * once the transaction commits.
   */
  private static async reserve(
    store: OrganizationsStore,
    input: InviteMembersInput,
    batch: KeyedBatch,
    budget: number | null,
  ): Promise<Reservation> {
    await InviteMembers.authorize(store, input);
    const settled: InviteMembersOutput | null = await InviteMembers.settle(store, batch);
    if (settled !== null) {
      return settled;
    }
    await store.invitationBatchReplays.lockOrganization(batch.key.organizationId);
    let budgeted: Admission;
    try {
      budgeted = budget === null ? null : await InviteMembers.admit(store, batch, budget);
    } catch (error) {
      const refusal: unknown = toOrganizationRefusal(error);
      if (refusal instanceof OrganizationRefusal) {
        // Answered once the transaction commits the abandoned reservations the admission deleted,
        // so a refusal never undoes that cleanup.
        return { refusal };
      }
      throw error;
    }
    if (budgeted === 'busy') {
      return { busy: true };
    }
    if (budgeted !== null && 'uncertain' in budgeted) {
      const limited: unknown = toOrganizationRefusal(budgeted.uncertain);
      return limited instanceof OrganizationRefusal ? { busy: true, limited } : { busy: true };
    }
    if (budgeted !== null) {
      return budgeted;
    }
    const leaseId: string | null = await store.invitationBatchReplays.reserve(
      batch.key,
      batch.request,
    );
    if (leaseId !== null) {
      return leaseId;
    }
    const meanwhile: InviteMembersOutput | null = await InviteMembers.settle(store, batch);
    if (meanwhile !== null) {
      return meanwhile;
    }
    // The key is held without a live row: another request reserves it, a batch runs past its lease,
    // a takeover or a purge holds its expired row. Who holds it, and with which batch, is unknown,
    // so the answer is the retryable one whatever the body, never a terminal 422.
    throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
  }

  /**
   * Method admit
   *
   * @description
   * Checks the replay record budget of the organization for a key without a live row, as one step
   * with its reservation: the reservations of the organization are serialized from here to the
   * commit of the reservation, so concurrent new keys never take it past the budget. When no place
   * is left, a row of the key committed by a request that reserved it before this one took the
   * lock still answers as before (a replay, `409` or `422`), and a batch of the key still running
   * past its lease answers the retryable `idempotency-request-in-progress`, whatever the body, as
   * when the budget is not full (an expired reservation never decides a terminal answer);
   * otherwise the batch answers `invitation-keyed-batch-limit-reached` and the key is not reserved.
   * Nothing here waits on a batch. When another admission of the organization holds the lock, the
   * key is read first, without a lock (`findStanding`): its record or its reservation answers at
   * once as above, and only a key without any row waits for the lock (`busy`).
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedBatch} batch - The scoped key and the canonical batch.
   * @param {number} budget - The replay record budget of the organization.
   * @returns {Promise<InviteMembersOutput | null | 'busy'>} The stored outcome of the key, `null` once a
   * place is left for it, or `busy` when another admission of the organization holds its lock.
   * @throws {InvitationKeyedBatchLimitReachedError} When the organization holds `budget` keyed
   * batches.
   * @throws {OrganizationRefusal} `idempotency-request-in-progress` while a batch of the key runs.
   */
  private static async admit(
    store: OrganizationsStore,
    batch: KeyedBatch,
    budget: number,
  ): Promise<Admission> {
    if (!(await store.invitationBatchReplays.tryLockBudget(batch.key.organizationId))) {
      // A key that already has a row needs no place: answer it rather than wait for the lock.
      const standing: StoredInvitationBatch | null = await InviteMembers.standing(store, batch);
      return standing === null ? 'busy' : InviteMembers.answer(standing);
    }
    let usage: KeyedInvitationBatchUsage = await store.invitationBatchReplays.usage(
      batch.key.organizationId,
      budget,
    );
    if (usage.heldPastLease > 0 && !isKeyedInvitationBatchAvailable(budget, usage)) {
      // A batch held past its lease may have rolled back between the reclaim and the count: read
      // once more before refusing.
      usage = await store.invitationBatchReplays.usage(batch.key.organizationId, budget);
    }
    try {
      assertKeyedInvitationBatchAvailable(budget, usage);
      return null;
    } catch (error) {
      // One read, one snapshot: a batch of the key that commits meanwhile is either still a
      // reservation here or already its record, never neither.
      const standing: StoredInvitationBatch | null = await InviteMembers.standing(store, batch);
      if (standing !== null) {
        return InviteMembers.answer(standing);
      }
      if (
        error instanceof InvitationKeyedBatchLimitReachedError &&
        usage.heldPastLease > 0 &&
        isKeyedInvitationBatchAvailable(budget, verifiedKeyedInvitationBatchUsage(usage))
      ) {
        // Full only with reservations past their lease counted, whose batch may have ended (a
        // purge deleting it, a backlog beyond the reclaim): not a verified refusal yet.
        return { uncertain: error };
      }
      throw error;
    }
  }

  /**
   * Method standing
   *
   * @description
   * The row of the key that answers for it (`findStanding`), unless it is a reservation past its
   * lease that no transaction holds any longer: an abandoned reservation decides nothing, and the
   * key keeps trying its admission, which reclaims it.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedBatch} batch - The scoped key and the canonical batch.
   * @returns {Promise<StoredInvitationBatch | null>} The row that answers, or `null`.
   */
  private static async standing(
    store: OrganizationsStore,
    batch: KeyedBatch,
  ): Promise<StoredInvitationBatch | null> {
    const standing: StoredInvitationBatch | null = await store.invitationBatchReplays.findStanding(
      batch.key,
      batch.request,
    );
    if (
      standing?.state === 'reserved' &&
      !standing.live &&
      !(await store.invitationBatchReplays.isReservationHeld(batch.key))
    ) {
      return null;
    }
    return standing;
  }

  /**
   * Method settle
   *
   * @description
   * Answers the live reservation or record of the key, if any, once the actor still manages the
   * organization in the snapshot of the row (a replay creates nothing, so it never waits on a role
   * change in progress): a record replays its outcome to an equivalent batch; a reservation
   * answers `idempotency-request-in-progress` to the same batch, which is still running; any other
   * batch answers `idempotency-key-reused`.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedBatch} batch - The scoped key and the canonical batch.
   * @returns {Promise<InviteMembersOutput | null>} The stored outcome, or `null` when the key is
   * free.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden` or
   * `idempotency-request-in-progress`.
   * @throws {InvitationBatchKeyReusedError} For a batch that is not the one that holds the key.
   */
  private static async settle(
    store: OrganizationsStore,
    batch: KeyedBatch,
  ): Promise<InviteMembersOutput | null> {
    const stored: StoredInvitationBatch | null = await store.invitationBatchReplays.findLive(
      batch.key,
      batch.request,
    );
    return stored === null ? null : InviteMembers.answer(stored);
  }

  /**
   * Method answer
   *
   * @description
   * What a row of the key answers once the actor still manages the organization in the snapshot of
   * the row: a record its outcome to an equivalent batch, a reservation
   * `idempotency-request-in-progress` to the same batch, either `idempotency-key-reused` to another.
   *
   * @param {StoredInvitationBatch} stored - The row of the key.
   * @returns {InviteMembersOutput} The stored outcome of an equivalent batch.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden` or
   * `idempotency-request-in-progress`.
   * @throws {InvitationBatchKeyReusedError} For a batch that is not the one that holds the key.
   */
  private static answer(stored: StoredInvitationBatch): InviteMembersOutput {
    if (stored.actorRole === null) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    assertManagesOrganization(stored.actorRole);
    if (stored.state === 'reserved' && !stored.live) {
      // Past its lease, its batch still holds the key and may still commit: whatever the body,
      // the answer is the retryable one, never a terminal 422.
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    }
    if (!stored.sameRequest) {
      throw new InvitationBatchKeyReusedError();
    }
    if (stored.state === 'reserved') {
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    }
    return { invitations: stored.invitations };
  }

  /**
   * Method issue
   *
   * @description
   * Runs the batch once the actor and the organization are found: locks the allowances of the
   * sender and of the organization, checks the actor's role again under a share lock, decides each
   * address, refuses a batch that needs more emails than remain, then stores the new invitations
   * with their ledger entries and events.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {InviteMembersInput} input - The batch.
   * @param {{ readonly organization: Organization; readonly addresses: readonly EmailAddress[];
   * readonly now: Date }} batch - The organization, the distinct addresses and the instant.
   * @returns {Promise<InviteMembersOutput>} The outcome of each distinct address.
   */
  private static async issue(
    store: OrganizationsStore,
    input: InviteMembersInput,
    batch: {
      readonly organization: Organization;
      readonly addresses: readonly EmailAddress[];
      readonly now: Date;
    },
  ): Promise<InviteMembersOutput> {
    const { organization, addresses, now } = batch;
    const windowStart = invitationEmailWindowStart(now);
    const senderUsage = await store.invitationEmails.lockSenderUsage(
      input.actorUserId,
      windowStart,
    );
    const usage: InvitationEmailUsage = await store.invitationEmails.lockUsage(
      input.organizationId,
      windowStart,
    );
    const currentActor = await requireActorMembership(
      store,
      input.organizationId,
      input.actorUserId,
      'share',
    );
    assertManagesOrganization(currentActor.role);
    const planned: PlannedAddress[] = [];
    for (const address of addresses) {
      planned.push(await InviteMembers.plan(store, input.organizationId, address));
    }
    assertInvitationBatchAvailable(
      senderUsage,
      usage,
      planned.filter((entry: PlannedAddress) => entry.decided === null).length,
      now,
    );
    const mail: InvitationMail = {
      inviterUserId: input.actorUserId,
      inviterName: await senderNameOf(store, input.actorUserId),
      organizationName: organization.snapshot.name,
      memberCount: await store.members.countSeats(input.organizationId),
      language: organization.snapshot.defaultLanguage,
    };
    const invitations: InvitationOutcome[] = [];
    for (const entry of planned) {
      invitations.push(
        entry.decided ??
          (await InviteMembers.invite(store, input, mail, { address: entry.address, now })),
      );
    }
    return { invitations };
  }

  /**
   * Method plan
   *
   * @description
   * Decides the outcome of one address without writing anything: `already-member` for the address
   * of an active member, `already-invited` with its pending invitation, or nothing yet for an
   * address to invite.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {string} organizationId - The organization of the request.
   * @param {EmailAddress} address - The address.
   * @returns {Promise<PlannedAddress>} The address and its outcome, if decided.
   */
  private static async plan(
    store: OrganizationsStore,
    organizationId: string,
    address: EmailAddress,
  ): Promise<PlannedAddress> {
    if (await store.members.hasActiveMemberWithEmail(organizationId, address)) {
      return {
        address,
        decided: { email: address.value, outcome: 'already-member', invitationId: null },
      };
    }
    const pending: Invitation | null = await store.invitations.findPendingTo(
      organizationId,
      address,
    );
    return {
      address,
      decided:
        pending === null
          ? null
          : { email: address.value, outcome: 'already-invited', invitationId: pending.id },
    };
  }

  /**
   * Method invite
   *
   * @description
   * Stores the invitation of an address to invite, records its email in the ledger and appends its
   * event. The lock of the ledger serializes the batches of the organization, so no other batch
   * inserts the same address meanwhile; should a pending invitation of the address exist all the
   * same, the address answers `already-invited` with it and nothing is recorded.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {InviteMembersInput} input - The batch.
   * @param {InvitationMail} mail - The sender, the organization and the language of the email.
   * @param {{ readonly address: EmailAddress; readonly now: Date }} sending - The address and the
   * instant of the sending.
   * @returns {Promise<InvitationOutcome>} What became of the address.
   */
  private static async invite(
    store: OrganizationsStore,
    input: InviteMembersInput,
    mail: InvitationMail,
    sending: { readonly address: EmailAddress; readonly now: Date },
  ): Promise<InvitationOutcome> {
    const { address, now } = sending;
    const invitation: Invitation | null = await store.invitations.insertPending(
      Invitation.issue(input.organizationId, address, input.role, input.actorUserId, now),
    );
    if (invitation === null) {
      const concurrent: Invitation | null = await store.invitations.findPendingTo(
        input.organizationId,
        address,
      );
      return {
        email: address.value,
        outcome: 'already-invited',
        invitationId: concurrent?.id ?? null,
      };
    }
    await store.invitationEmails.record(invitation, input.actorUserId);
    await store.events.invitationIssued(invitation, mail);
    return { email: address.value, outcome: 'invited', invitationId: invitation.id };
  }
  // #endregion
}
