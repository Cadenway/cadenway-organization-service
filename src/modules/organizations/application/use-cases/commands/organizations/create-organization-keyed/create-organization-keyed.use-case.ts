import { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { distinctAddresses } from '../../../../../domain/policies/invitations/invitation-batch.policy.js';
import {
  assertKeyedOrganizationCreationAvailable,
  KEYED_ORGANIZATION_CREATION_BUDGET,
} from '../../../../../domain/policies/organizations/keyed-organization-creation-budget.policy.js';
import { assertOrganizationCreationKeyWithinWindow } from '../../../../../domain/policies/organizations/keyed-organization-creation.policy.js';
import type { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import type { KeyedOrganizationCreationUsage } from '../../../../../domain/value-objects/organizations/keyed-organization-creation-usage.value-object.js';
import { OrganizationCreationKey } from '../../../../../domain/value-objects/organizations/organization-creation-key.value-object.js';
import type { OrganizationDraft } from '../../../../../domain/value-objects/organizations/organization-draft.value-object.js';
import { OrganizationCreationRequest } from '../../../../../domain/value-objects/organizations/organization-creation-request.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { AdmissionPacing } from '../../../../models/invitations/admission-pacing.model.js';
import type { LeaseDeadline } from '../../../../models/invitations/lease-deadline.model.js';
import type { FoundedOrganization } from '../../../../models/organizations/founded-organization.model.js';
import type { KeyedCreationAnswer } from '../../../../models/organizations/keyed-creation-answer.model.js';
import { KeyedOrganizationCreationAdmissionBusyError } from '../../../../models/organizations/keyed-organization-creation-admission-busy.model.js';
import type { OrganizationCreationReplayKey } from '../../../../models/organizations/organization-creation-replay-key.model.js';
import type { OrganizationFounding } from '../../../../models/organizations/organization-founding.model.js';
import type { StoredOrganizationCreation } from '../../../../models/organizations/stored-organization-creation.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { Refusal } from '../../../../models/refusals/refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { foundOrganization } from '../../../../services/organizations/organization-founding.service.js';
import {
  admissionPauseOf,
  SYSTEM_ADMISSION_PACING,
} from '../../../../services/replays/admission-pause.service.js';
import type { CreateOrganizationKeyedInput } from './create-organization-keyed.input.js';
import type { CreateOrganizationKeyedOutput } from './create-organization-keyed.output.js';

/**
 * Interface KeyedCreation
 *
 * @description
 * A keyed creation once its request is checked, before its key is looked up: its scoped key, the
 * instant its key carries, its fingerprint, and either the creation to run or the final refusal
 * the form already earns (an address that is invalid or reserved), recorded like any other.
 */
interface KeyedCreation {
  // #region Properties
  /** The key, scoped to the actor. */
  readonly key: OrganizationCreationReplayKey;

  /** The key as checked, with the instant it carries. */
  readonly creationKey: OrganizationCreationKey;

  /** The canonical request, whose fingerprint the key holds. */
  readonly request: OrganizationCreationRequest;

  /** The creation to run, or the final refusal of its form. */
  readonly founding: OrganizationFounding | { readonly refusal: Refusal };

  /** When the request arrived, `N` of the retry window. */
  readonly now: Date;
  // #endregion
}

/**
 * Type Reservation
 *
 * @description
 * What the first transaction of a keyed creation settles: the answer a live record replays, the id
 * of the lease it reserved, a refusal answered once that transaction committed, or `busy` when
 * another admission of the user held its lock, to try again outside any transaction.
 *
 * @type {object}
 */
type Reservation =
  | { readonly replayed: KeyedCreationAnswer }
  | { readonly leaseId: string }
  | { readonly refused: OrganizationRefusal }
  | { readonly busy: true };

/**
 * Constant RECORDED_REFUSALS
 *
 * @description
 * The refusals of the creation itself, its final answers, recorded under the key and replayed:
 * `404 user.not-synchronized`, `409 organization.slug-taken`, the `422` of the address and
 * `429 invitation.daily-limit-reached` (`createOrganizationKeyedInternal`).
 *
 * @type {ReadonlySet<Refusal['reason']>}
 */
const RECORDED_REFUSALS: ReadonlySet<Refusal['reason']> = new Set<Refusal['reason']>([
  'user-not-synchronized',
  'slug-taken',
  'slug-invalid',
  'slug-reserved',
  'invitation-daily-limit-reached',
]);

/**
 * Function recordedRefusalOf
 *
 * @description
 * The final refusal an error of the creation stands for, or `null` for anything else (a failure,
 * which records nothing).
 *
 * @param {unknown} error - What the creation threw.
 * @returns {Refusal | null} The refusal to record.
 */
function recordedRefusalOf(error: unknown): Refusal | null {
  const refusal: unknown = toOrganizationRefusal(error);
  return refusal instanceof OrganizationRefusal && RECORDED_REFUSALS.has(refusal.refusal.reason)
    ? refusal.refusal
    : null;
}

/**
 * Class CreateOrganizationKeyed
 *
 * @description
 * Creates an organization owned by the actor exactly as `CreateOrganization` does, with an
 * `Idempotency-Key` scoped to the actor (`POST /internal/v1/organization-creations`,
 * `createOrganizationKeyedInternal`), so that a retry never creates a second organization.
 *
 * The key and the body are checked first: a key that is not a UUIDv7 and a name or an invited
 * address the domain refuses answer `400`, before the replay lookup and without
 * `Idempotency-Key-Status`. Then, per actor and key, in this order:
 *
 * 1. a live record of the key replays its answer, a `201` or a final refusal, to an equivalent
 *    body, and answers `idempotency-key-reused` to another, whatever the instant of the key;
 * 2. a live reservation of the key answers `idempotency-request-in-progress`;
 * 3. a key whose instant is outside the retry window answers `idempotency-key-expired`;
 * 4. a fresh key is reserved only while the actor holds fewer keyed creations than the replay
 *    record budget, live records plus reservations under a live lease: the check and the
 *    reservation are one step, serialized per actor, in a short system transaction that commits
 *    the reservation; a full budget answers `organization-keyed-creation-limit-reached` and
 *    reserves nothing;
 * 5. the creation runs in a second system transaction bounded by the lease of the reservation, in a
 *    savepoint, and its final answer, the organization or a final refusal (`RECORDED_REFUSALS`),
 *    turns the reservation into the record of the key last, in the same transaction: the
 *    organization, its owner, its invitations, their outbox events and the record commit together,
 *    or the refusal and its record do, the creation's writes rolled back to the savepoint. A failure
 *    records nothing and deletes the reservation, best effort; the lease frees it otherwise.
 *
 * Every refusal given at or after the lookup comes back as an output with `refused`, a replay with
 * `replayed`, a creation with `recorded`; the failures of the service throw, without status.
 */
export class CreateOrganizationKeyed {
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
   * The clock of the service, `N` of the retry window and the instant of the creation.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /**
   * Property budget
   *
   * @description
   * The replay record budget of a user.
   *
   * @type {number}
   * @readonly
   */
  private readonly budget: number;

  /**
   * Property pacing
   *
   * @description
   * How a keyed creation waits for the admission lock of its user between attempts.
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
   * Takes the ports of the creation and the replay record budget.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The clock of the service.
   * @param {number} budget - The replay record budget of a user.
   * @param {AdmissionPacing} pacing - How a keyed creation waits for the admission lock.
   * @constructor
   */
  public constructor(
    unitOfWork: OrganizationsUnitOfWork,
    clock: Clock,
    budget: number = KEYED_ORGANIZATION_CREATION_BUDGET,
    pacing: AdmissionPacing = SYSTEM_ADMISSION_PACING,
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
   * Runs the keyed creation.
   *
   * @param {CreateOrganizationKeyedInput} input - The form, its creator and its key.
   * @returns {Promise<CreateOrganizationKeyedOutput>} The answer and its `Idempotency-Key-Status`.
   * @throws {OrganizationRefusal} `invalid-header` or `invalid-field`, before the replay lookup.
   * @throws {KeyedOrganizationCreationAdmissionBusyError} When the admission lock stayed taken.
   */
  public async execute(
    input: CreateOrganizationKeyedInput,
  ): Promise<CreateOrganizationKeyedOutput> {
    let creation: KeyedCreation;
    try {
      creation = CreateOrganizationKeyed.prepare(input, this.clock.now());
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
    try {
      return await this.keyed(creation);
    } catch (error) {
      const refusal: unknown = toOrganizationRefusal(error);
      if (refusal instanceof OrganizationRefusal) {
        return { keyStatus: 'refused', answer: { kind: 'refused', refusal: refusal.refusal } };
      }
      throw refusal;
    }
  }

  /**
   * Method prepare
   *
   * @description
   * Checks the key and the form before the replay lookup: the key must be a UUIDv7, the name and the
   * invited addresses must be valid. An address the form gives or derives that is invalid or
   * reserved is a final refusal of the creation, kept to be recorded under the key.
   *
   * @param {CreateOrganizationKeyedInput} input - The request.
   * @param {Date} now - When it arrived.
   * @returns {KeyedCreation} The checked creation.
   * @throws {InvalidOrganizationCreationKeyError} For a key that is not a UUIDv7.
   * @throws {InvalidOrganizationNameError} For a name the domain refuses.
   * @throws {InvalidEmailAddressError} For an invalid invited address.
   */
  private static prepare(input: CreateOrganizationKeyedInput, now: Date): KeyedCreation {
    const creationKey: OrganizationCreationKey = OrganizationCreationKey.parse(
      input.idempotencyKey,
    );
    const addresses: EmailAddress[] = distinctAddresses(input.inviteEmails);
    let founding: OrganizationFounding | { readonly refusal: Refusal };
    try {
      const draft: OrganizationDraft = Organization.found(
        {
          name: input.name,
          slug: input.slug,
          teamSize: input.teamSize,
          primaryUse: input.primaryUse,
          ownerUserId: input.actorUserId,
        },
        now,
      );
      founding = {
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress ?? null,
        draft,
        addresses,
        now,
      };
    } catch (error) {
      const refusal: Refusal | null = recordedRefusalOf(error);
      if (refusal === null) {
        throw error;
      }
      founding = { refusal };
    }
    return {
      key: { actorUserId: input.actorUserId, key: creationKey.value },
      creationKey,
      request: OrganizationCreationRequest.of({
        name: input.name,
        slug: input.slug,
        teamSize: input.teamSize,
        primaryUse: input.primaryUse,
        addresses,
      }),
      founding,
      now,
    };
  }

  /**
   * Method keyed
   *
   * @description
   * Settles the key in a first, short transaction, then runs the creation and records its final
   * answer in a second one. A creation that fails deletes its reservation afterwards, best effort,
   * so the key runs again at once; the lease frees it otherwise.
   *
   * @param {KeyedCreation} creation - The checked creation.
   * @returns {Promise<CreateOrganizationKeyedOutput>} The answer and its status.
   * @throws {OrganizationRefusal} A refusal given now, not recorded.
   */
  private async keyed(creation: KeyedCreation): Promise<CreateOrganizationKeyedOutput> {
    const settled: Exclude<Reservation, { readonly busy: true }> = await this.settleKey(creation);
    if ('replayed' in settled) {
      return { keyStatus: 'replayed', answer: settled.replayed };
    }
    if ('refused' in settled) {
      throw settled.refused;
    }
    const { key, request } = creation;
    const leaseId: string = settled.leaseId;
    // Where the deadline of the lease governs the timeouts of the transaction: a statement the
    // server cancels on such a timeout is the creation reaching its deadline.
    const deadline: { lease: LeaseDeadline | null } = { lease: null };
    try {
      const answer: KeyedCreationAnswer = await this.unitOfWork.runAcrossOrganizations(
        async (store: OrganizationsStore): Promise<KeyedCreationAnswer> => {
          deadline.lease = null;
          deadline.lease = await store.organizationCreationReplays.bound(key, leaseId);
          if (deadline.lease === null) {
            throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
          }
          const final: KeyedCreationAnswer = await CreateOrganizationKeyed.run(store, creation);
          if (!(await store.organizationCreationReplays.complete(key, leaseId, request, final))) {
            // The lease is too close to its end, or was taken over: everything rolls back, the
            // organization and its outbox rows included, and the key may run again.
            throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
          }
          return final;
        },
      );
      return { keyStatus: answer.kind === 'created' ? 'recorded' : 'refused', answer };
    } catch (error) {
      await this.release(key, leaseId);
      const timeout: 'statement' | 'idle' | 'lease' | null = this.unitOfWork.timeoutOf(error);
      if (
        timeout === 'lease' ||
        (timeout === 'statement' && deadline.lease?.governsStatements === true) ||
        (timeout === 'idle' && deadline.lease?.governsIdle === true)
      ) {
        // The creation reached the deadline of its lease and rolled back: nothing is recorded,
        // the same key may run again.
        throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
      }
      throw error;
    }
  }

  /**
   * Method run
   *
   * @description
   * The final answer of the creation, in its transaction: the organization it created, or a final
   * refusal, with the creation's writes rolled back to its savepoint. Any other error passes
   * through, and the transaction rolls back.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedCreation} creation - The checked creation.
   * @returns {Promise<KeyedCreationAnswer>} The answer to record.
   */
  private static async run(
    store: OrganizationsStore,
    creation: KeyedCreation,
  ): Promise<KeyedCreationAnswer> {
    const { founding } = creation;
    if ('refusal' in founding) {
      return { kind: 'refused', refusal: founding.refusal };
    }
    try {
      const created: FoundedOrganization = await store.organizationCreationReplays.isolate(
        (): Promise<FoundedOrganization> => foundOrganization(store, founding),
      );
      return { kind: 'created', created };
    } catch (error) {
      const refusal: Refusal | null = recordedRefusalOf(error);
      if (refusal === null) {
        throw toOrganizationRefusal(error);
      }
      return { kind: 'refused', refusal };
    }
  }

  /**
   * Method settleKey
   *
   * @description
   * Runs the first transaction of a keyed creation until it settles the key. When another
   * admission of the user holds its lock, the transaction ends at once, giving its pooled
   * connection back, and the request tries again after a jittered pause, outside any transaction,
   * while the planned pauses stay within `AdmissionPacing.waitMs`; beyond it, the request fails.
   *
   * @param {KeyedCreation} creation - The checked creation.
   * @returns {Promise<Exclude<Reservation, { readonly busy: true }>>} What the transaction settled.
   * @throws {KeyedOrganizationCreationAdmissionBusyError} When the lock stayed taken.
   */
  private async settleKey(
    creation: KeyedCreation,
  ): Promise<Exclude<Reservation, { readonly busy: true }>> {
    let waited: number = 0;
    for (let attempt: number = 1; ; attempt += 1) {
      const settled: Reservation = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<Reservation> =>
          CreateOrganizationKeyed.reserve(store, creation, this.budget),
      );
      if (!('busy' in settled)) {
        return settled;
      }
      const pause: number = admissionPauseOf(attempt, this.pacing.jitter());
      if (waited + pause > this.pacing.waitMs) {
        throw new KeyedOrganizationCreationAdmissionBusyError(attempt);
      }
      waited += pause;
      await this.pacing.pause(pause);
    }
  }

  /**
   * Method reserve
   *
   * @description
   * The first transaction of a keyed creation: settles the key from its live record or
   * reservation, then checks the retry window, then, under the admission lock of the actor, the
   * replay record budget, and reserves the key. A refusal after the lock is returned, so that the
   * transaction commits the abandoned reservations the count deleted. When the key is not free for
   * the reservation (a transaction still holds its expired row), the request is settled from a
   * live row committed by then, and otherwise answers the retryable
   * `idempotency-request-in-progress`.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedCreation} creation - The checked creation.
   * @param {number} budget - The replay record budget of a user.
   * @returns {Promise<Reservation>} What the transaction settled.
   * @throws {OrganizationRefusal} `idempotency-key-reused` or `idempotency-request-in-progress`.
   * @throws {OrganizationCreationKeyExpiredError} For a fresh key outside the retry window.
   */
  private static async reserve(
    store: OrganizationsStore,
    creation: KeyedCreation,
    budget: number,
  ): Promise<Reservation> {
    const replays = store.organizationCreationReplays;
    const settled: Reservation | null = await CreateOrganizationKeyed.settle(store, creation);
    if (settled !== null) {
      return settled;
    }
    assertOrganizationCreationKeyWithinWindow(creation.creationKey, creation.now);
    if (!(await replays.tryLockBudget(creation.key.actorUserId))) {
      // A key that has a live row needs no place: answer it rather than wait for the lock.
      return (await CreateOrganizationKeyed.settle(store, creation)) ?? { busy: true };
    }
    try {
      const usage: KeyedOrganizationCreationUsage = await replays.usage(
        creation.key.actorUserId,
        budget,
      );
      try {
        assertKeyedOrganizationCreationAvailable(budget, usage);
      } catch (error) {
        // A request of the key that committed meanwhile is either its reservation or its record.
        const meanwhile: Reservation | null = await CreateOrganizationKeyed.settle(store, creation);
        if (meanwhile !== null) {
          return meanwhile;
        }
        throw error;
      }
      const leaseId: string | null = await replays.reserve(creation.key, creation.request);
      if (leaseId !== null) {
        return { leaseId };
      }
      const meanwhile: Reservation | null = await CreateOrganizationKeyed.settle(store, creation);
      if (meanwhile !== null) {
        return meanwhile;
      }
      // A transaction holds the expired row of the key (a creation about to roll back past its
      // lease, a purge): the answer is the retryable one whatever the body.
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    } catch (error) {
      const refusal: unknown = toOrganizationRefusal(error);
      if (refusal instanceof OrganizationRefusal) {
        return { refused: refusal };
      }
      throw refusal;
    }
  }

  /**
   * Method settle
   *
   * @description
   * Answers from the live row of the key, if any: a record replays its answer to an equivalent
   * body and answers `idempotency-key-reused` to another; a reservation answers
   * `idempotency-request-in-progress`, whatever the body, since its creation may still end without
   * an answer.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {KeyedCreation} creation - The checked creation.
   * @returns {Promise<Reservation | null>} The replayed answer, or `null` when the key is free.
   * @throws {OrganizationRefusal} `idempotency-key-reused` or `idempotency-request-in-progress`.
   */
  private static async settle(
    store: OrganizationsStore,
    creation: KeyedCreation,
  ): Promise<Reservation | null> {
    const stored: StoredOrganizationCreation | null =
      await store.organizationCreationReplays.findLive(creation.key, creation.request);
    if (stored === null) {
      return null;
    }
    if (stored.state === 'reserved' || stored.answer === null) {
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    }
    if (!stored.sameRequest) {
      throw new OrganizationRefusal({ reason: 'idempotency-key-reused' });
    }
    return { replayed: stored.answer };
  }

  /**
   * Method release
   *
   * @description
   * Deletes the reservation of a creation that did not commit, in a transaction of its own; a
   * failure is left to the lease, which frees the key once it runs out.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease of the creation.
   * @returns {Promise<void>} Resolves once deleted, or once given up.
   */
  private async release(key: OrganizationCreationReplayKey, leaseId: string): Promise<void> {
    try {
      await this.unitOfWork.runAcrossOrganizations((store: OrganizationsStore): Promise<void> =>
        store.organizationCreationReplays.release(key, leaseId),
      );
    } catch {
      // The lease of `KEYED_ORGANIZATION_CREATION_LEASE_MS` frees the key.
    }
  }
  // #endregion
}
