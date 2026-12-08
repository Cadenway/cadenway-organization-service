import type { OrganizationDeletionStateModel } from '../models/organization-deletions/organization-deletion-state.model.js';
import type { OrganizationDeletionStatesModel } from '../models/organization-deletions/organization-deletion-states.model.js';

import { DirectoryUser } from '../../domain/aggregates/directory-user/directory-user.aggregate.js';
import { Invitation } from '../../domain/aggregates/invitation/invitation.aggregate.js';
import { InvitationLink } from '../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import type { InvitationLinkState } from '../../domain/value-objects/invitation-links/invitation-link-state.value-object.js';
import type { IssuedInvitationLinkToken } from '../models/invitation-links/issued-invitation-link-token.model.js';
import type { StoredInvitationLink } from '../models/invitation-links/stored-invitation-link.model.js';
import { OwnershipTransfer } from '../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferDraft } from '../../domain/value-objects/ownership-transfers/ownership-transfer-draft.value-object.js';
import type { OwnershipTransferState } from '../../domain/value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import type { TransferEventActor } from '../models/ownership-transfers/transfer-event-actor.model.js';
import type { TransferRequestFacts } from '../models/ownership-transfers/transfer-request-facts.model.js';
import type { ReceivedOwnershipTransferView } from '../projections/ownership-transfers/received-ownership-transfer-view.projection.js';
import type { ReplayRecord } from '../models/replays/replay-record.model.js';
import type { ReplayScope } from '../models/replays/replay-scope.model.js';
import { Member } from '../../domain/aggregates/member/member.aggregate.js';
import { Organization } from '../../domain/aggregates/organization/organization.aggregate.js';
import { OrganizationDeletion } from '../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OrganizationDeletionDraft } from '../../domain/value-objects/organization-deletions/organization-deletion-draft.value-object.js';
import type { OrganizationDeletionState } from '../../domain/value-objects/organization-deletions/organization-deletion-state.value-object.js';
import type { DeletedOrganizationPage } from '../models/organization-deletions/deleted-organization-page.model.js';
import type { DeletedOrganizationView } from '../projections/organization-deletions/deleted-organization-view.projection.js';
import type { PendingOrganizationDeletionView } from '../projections/organization-deletions/pending-organization-deletion-view.projection.js';
import type { OwnedOrganizationDeletionView } from '../projections/organization-deletions/owned-organization-deletion-view.projection.js';
import { SlugTakenError } from '../../domain/errors/organizations/slug-taken.error.js';
import { takesSeat } from '../../domain/policies/members/seat.policy.js';
import type { SeatEntitlement } from '../../domain/value-objects/billing/seat-entitlement.value-object.js';
import { LEGACY_FREE_SEAT_ENTITLEMENT } from '../../domain/value-objects/billing/seat-entitlement.value-object.js';
import { EmailAddress } from '../../domain/value-objects/email/email-address.value-object.js';
import type { DirectoryUserState } from '../../domain/value-objects/directory/directory-user-state.value-object.js';
import { FORMER_MEMBER_NAME } from '../../domain/value-objects/directory/former-member-name.value-object.js';
import {
  INVITATION_BATCH_COMMIT_MARGIN_MS,
  INVITATION_BATCH_LEASE_MS,
  invitationBatchReplayExpiresAt,
} from '../../domain/policies/invitations/invitation-batch-replay.policy.js';
import { keyedInvitationBatchStoredToRead } from '../../domain/policies/invitations/keyed-invitation-batch-budget.policy.js';
import type { InvitationBatchRequest } from '../../domain/value-objects/invitations/invitation-batch-request.value-object.js';
import type { InvitationDraft } from '../../domain/value-objects/invitations/invitation-draft.value-object.js';
import type { InvitationEmailUsage } from '../../domain/value-objects/invitations/invitation-email-usage.value-object.js';
import type { InvitationState } from '../../domain/value-objects/invitations/invitation-state.value-object.js';
import type { KeyedInvitationBatchUsage } from '../../domain/value-objects/invitations/keyed-invitation-batch-usage.value-object.js';
import type { MemberDraft } from '../../domain/value-objects/members/member-draft.value-object.js';
import type { MemberState } from '../../domain/value-objects/members/member-state.value-object.js';
import type { Role } from '../../domain/value-objects/members/role.value-object.js';
import type { OrganizationDraft } from '../../domain/value-objects/organizations/organization-draft.value-object.js';
import type { OrganizationState } from '../../domain/value-objects/organizations/organization-state.value-object.js';
import { searchKeyOf } from '../../domain/value-objects/search/search-key.value-object.js';
import type { InvitationBatchReplayKey } from '../models/invitations/invitation-batch-replay-key.model.js';
import type { InvitationBatchReplay } from '../models/invitations/invitation-batch-replay.model.js';
import type { InvitationMail } from '../models/invitations/invitation-mail.model.js';
import type { LeaseDeadline } from '../models/invitations/lease-deadline.model.js';
import type { ActorInvitationRead } from '../models/invitations/actor-invitation-read.model.js';
import type { StoredInvitationBatch } from '../models/invitations/stored-invitation-batch.model.js';
import type { MemberActivity } from '../models/members/member-activity.model.js';
import type { MemberFilters } from '../models/members/member-filters.model.js';
import type { Page } from '../models/pagination/page.model.js';
import type { PagePosition } from '../models/pagination/page-position.model.js';
import type { OrganizationsStore } from '../models/transactions/organizations-store.model.js';
import type { UnitOfWorkOptions } from '../models/transactions/unit-of-work-options.model.js';
import type { Clock } from '../ports/outbound/time/organizations/clock.port.js';
import type { VerifiedEmailAuthority } from '../ports/outbound/identity/invitations/verified-email-authority.port.js';
import type { OrganizationsUnitOfWork } from '../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationOutcome } from '../projections/invitations/invitation-outcome.projection.js';
import type { InvitationView } from '../projections/invitations/invitation-view.projection.js';
import type { ReceivedInvitationView } from '../projections/invitations/received-invitation-view.projection.js';
import type { MemberView } from '../projections/members/member-view.projection.js';
import type { RoleCounts } from '../projections/members/role-counts.projection.js';
import type { MyOrganizationView } from '../projections/organizations/my-organization-view.projection.js';
import type { AuditEntryDraft } from '../models/audit/audit-entry-draft.model.js';
import type { AuditEntryView } from '../projections/audit/audit-entry-view.projection.js';
import {
  KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS,
  KEYED_ORGANIZATION_CREATION_LEASE_MS,
  KEYED_ORGANIZATION_CREATION_REPLAY_MS,
} from '../../domain/policies/organizations/keyed-organization-creation.policy.js';
import { keyedOrganizationCreationStoredToRead } from '../../domain/policies/organizations/keyed-organization-creation-budget.policy.js';
import type { KeyedOrganizationCreationUsage } from '../../domain/value-objects/organizations/keyed-organization-creation-usage.value-object.js';
import type { OrganizationCreationRequest } from '../../domain/value-objects/organizations/organization-creation-request.value-object.js';
import type { KeyedCreationAnswer } from '../models/organizations/keyed-creation-answer.model.js';
import type { OrganizationCreationReplayKey } from '../models/organizations/organization-creation-replay-key.model.js';
import type { StoredOrganizationCreation } from '../models/organizations/stored-organization-creation.model.js';

/** An event appended to the fake outbox. */
export interface RecordedEvent {
  // #region Properties
  /** Name of the event. */
  readonly name: string;

  /** What the use case handed to the port. */
  readonly payload: Readonly<Record<string, unknown>>;
  // #endregion
}

/** An entry of the fake ledger of invitation emails. */
export interface RecordedEmail {
  // #region Properties
  /** The organization that caused it. */
  readonly organizationId: string;

  /** The invitation sent. */
  readonly invitationId: string;

  /** When it went out. */
  readonly sentAt: Date;
  // #endregion
}

/** A fake replay record of an invitation batch. */
interface StoredReplay {
  // #region Properties
  /** The organization of the key. */
  readonly organizationId: string;

  /** The canonical form of the batch, standing for its fingerprint. */
  readonly request: string;

  /** A reservation while its batch runs, then the record of its outcome. */
  readonly state: 'reserved' | 'committed';

  /** The lease of a reservation, `null` for a record. */
  readonly leaseId: string | null;

  /** The outcome replayed; empty for a reservation. */
  readonly invitations: readonly InvitationOutcome[];

  /** When the replay ends. */
  readonly expiresAt: Date;
  // #endregion
}

/**
 * The scoped key of a replay record, as the primary key of `invitation_batch_replays` holds it.
 *
 * @param key - The organization, the actor and the key.
 * @returns One string per scoped key.
 */
function replayKeyOf(key: InvitationBatchReplayKey): string {
  return JSON.stringify([key.organizationId, key.actorUserId.toLowerCase(), key.key]);
}

/** A fake replay record of a keyed organization creation. */
interface StoredCreationReplay {
  // #region Properties
  /** The actor of the key. */
  readonly actorUserId: string;

  /** The canonical form of the request, standing for its fingerprint. */
  readonly request: string;

  /** A reservation while its creation runs, then the record of its final answer. */
  readonly state: 'reserved' | 'committed';

  /** The lease of a reservation, `null` for a record. */
  readonly leaseId: string | null;

  /** The final answer replayed; `null` for a reservation. */
  readonly answer: KeyedCreationAnswer | null;

  /** When the reservation or the record ends. */
  readonly expiresAt: Date;
  // #endregion
}

/**
 * The scoped key of a record of `organization_creation_replays`.
 *
 * @param key - The actor and the key.
 * @returns One string per scoped key.
 */
function creationReplayKeyOf(key: OrganizationCreationReplayKey): string {
  return JSON.stringify([key.actorUserId.toLowerCase(), key.key]);
}

/**
 * The scoped key of a record of `request_replays`.
 *
 * @param scope - The organization, the actor, the operation and the key.
 * @returns One string per scoped key.
 */
function requestReplayKeyOf(scope: ReplayScope): string {
  return JSON.stringify([
    scope.organizationId,
    scope.actorUserId.toLowerCase(),
    scope.operation,
    scope.key,
  ]);
}

/**
 * The stored link of a fake slot.
 *
 * @param row - The slot, or `undefined` when empty.
 * @returns The link and its sealed token, or `null`.
 */
function storedLinkOf(
  row: { readonly state: InvitationLinkState; readonly sealedToken: string } | undefined,
): StoredInvitationLink | null {
  return row === undefined
    ? null
    : { link: InvitationLink.restore(row.state), sealedToken: row.sealedToken };
}

/** The data of the fake database. */
interface Tables {
  // #region Properties
  /** Organizations by id. */
  organizations: Map<string, OrganizationState>;

  /** Memberships by id. */
  members: Map<string, MemberState>;

  /** The last activity of the memberships by id: the window and the version of the record. */
  activities: Map<string, { readonly lastActiveAt: Date; readonly version: number }>;

  /** Committed seat projections by organization. */
  seatEntitlements: Map<string, SeatEntitlement>;

  /** Invitations by id. */
  invitations: Map<string, InvitationState>;

  /** Directory entries by account. */
  directory: Map<string, DirectoryUserState>;

  /** Reservations for final account deletion. */
  deletionAttempts: Map<string, string>;

  /** The fake ledger of invitation emails. */
  invitationEmails: RecordedEmail[];

  /** The fake sender ledger, independent of tenant retention. */
  senderEmails: { readonly senderId: string; readonly sentAt: Date }[];

  /** The fake replay records, by scoped key. */
  replays: Map<string, StoredReplay>;

  /** The fake outbox. */
  events: RecordedEvent[];

  /** The fake audit log, the drafts as recorded. */
  audit: AuditEntryDraft[];

  /** The accounts each transaction held the directory entries of for its audit entries. */
  heldNames: string[][];

  /** The invitation links by organization, with their token digest and sealed token. */
  links: Map<
    string,
    { readonly state: InvitationLinkState; readonly digest: string; readonly sealedToken: string }
  >;

  /** The transfers of ownership by id. */
  transfers: Map<string, OwnershipTransferState>;

  /** The replay records of the keyed writes, by scoped key. */
  requestReplays: Map<
    string,
    {
      readonly request: string;
      readonly resourceId: string;
      readonly response: string;
      readonly expiresAt: Date;
    }
  >;

  /** The scheduled deletions by id. */
  deletions: Map<string, OrganizationDeletionState>;

  /** The tombstones by organization. */
  tombstones: Map<string, DeletedOrganizationView>;

  /** The replay records of the keyed organization creations, by scoped key. */
  creationReplays: Map<string, StoredCreationReplay>;
  // #endregion
}

/**
 * A copy of the data, as a transaction starts from.
 *
 * @param tables - The data.
 * @returns Its copy.
 */
function copyOf(tables: Tables): Tables {
  return {
    organizations: new Map(tables.organizations),
    members: new Map(tables.members),
    activities: new Map(tables.activities),
    seatEntitlements: new Map(tables.seatEntitlements),
    invitations: new Map(tables.invitations),
    directory: new Map(tables.directory),
    deletionAttempts: new Map(tables.deletionAttempts),
    invitationEmails: [...tables.invitationEmails],
    senderEmails: [...tables.senderEmails],
    replays: new Map(tables.replays),
    events: [...tables.events],
    audit: [...tables.audit],
    heldNames: [...tables.heldNames],
    links: new Map(tables.links),
    transfers: new Map(tables.transfers),
    requestReplays: new Map(tables.requestReplays),
    deletions: new Map(tables.deletions),
    tombstones: new Map(tables.tombstones),
    creationReplays: new Map(tables.creationReplays),
  };
}

/**
 * One page of items sorted by key, then id, after a position.
 *
 * @param items - Every item with its position, sorted.
 * @param after - Where the previous page ended.
 * @param limit - Page size.
 * @returns The page.
 */
function pageOf<TItem>(
  items: readonly { readonly item: TItem; readonly position: PagePosition }[],
  after: PagePosition | null,
  limit: number,
): Page<TItem> {
  const start: number =
    after === null ? 0 : items.findIndex(({ position }) => position.id === after.id) + 1;
  const kept = items.slice(start, start + limit);
  return {
    items: kept.map(({ item }) => item),
    next: items.length > start + limit ? (kept.at(-1)?.position ?? null) : null,
  };
}

/**
 * A fake `OrganizationsUnitOfWork` holding its data in memory, committed only when the work
 * resolves. `requestOrganizationId` plays the organization of the request context; reads in a
 * transaction of an organization see its rows only, as row-level security would.
 */
export class InMemoryOrganizations implements OrganizationsUnitOfWork, VerifiedEmailAuthority {
  // #region Properties
  /** The committed data. */
  public tables: Tables = {
    organizations: new Map(),
    members: new Map(),
    activities: new Map(),
    seatEntitlements: new Map(),
    invitations: new Map(),
    directory: new Map(),
    deletionAttempts: new Map(),
    invitationEmails: [],
    senderEmails: [],
    replays: new Map(),
    events: [],
    audit: [],
    heldNames: [],
    links: new Map(),
    transfers: new Map(),
    requestReplays: new Map(),
    deletions: new Map(),
    tombstones: new Map(),
    creationReplays: new Map(),
  };

  /** What the fake database answers for the keyed writes of the last hour. */
  public recentReplayWrites: { count: number; oldest: Date | null } = { count: 0, oldest: null };

  /** The clock of the fake database, which the replay records are written and read on. */
  public databaseClock: Clock | null = null;

  /** How each tenant transaction of a request was asked to open, in order. */
  public readonly requestOptions: UnitOfWorkOptions[] = [];

  /** Runs when a transaction gets its connection, as a slow checkout of the pool would. */
  public onCheckout: (() => void) | null = null;

  /** Makes every completion of a replay record fail, as a failure after the invitations would. */
  public failReplayRecords: boolean = false;

  /** How many times a reservation step locked the reservations of its organization. */
  public reservationLocks: number = 0;

  /** How many next attempts at the admission lock find it held by another admission. */
  public busyReservationLocks: number = 0;

  /** How many next waits for the sender allowance lock the server cancels on a timeout. */
  public cancelSenderLocks: number = 0;

  /** Whether the lease, rather than the role, sets the timeouts a keyed batch bounds itself by. */
  public leaseGovernsTimeouts: boolean = true;

  /** The errors of statements the fake database cancelled on a statement timeout. */
  private readonly cancellations: WeakSet<Error> = new WeakSet<Error>();

  /** Runs right before a batch stores its record, as a slow batch reaching its deadline would. */
  public beforeComplete: (() => void) | null = null;

  /** Leases handed out so far. */
  private leases: number = 0;

  /** Ids assigned so far. */
  private ids: number = 0;
  // #endregion

  // #region Methods
  /** Returns the verified account address in the test authority. */
  public find(userId: string): Promise<EmailAddress | null> {
    const user: DirectoryUserState | undefined = this.tables.directory.get(userId);
    return Promise.resolve(
      user === undefined || user.deleted || !user.emailVerified || user.email === null
        ? null
        : EmailAddress.parse(user.email),
    );
  }

  /** Which timeout made the fake database cancel a statement before any commit. */
  public timeoutOf(error: unknown): 'statement' | 'idle' | 'lease' | null {
    return error instanceof Error && this.cancellations.has(error) ? 'statement' : null;
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runInRequestOrganization<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
    options: UnitOfWorkOptions = {},
  ): Promise<TResult> {
    this.requestOptions.push(options);
    return this.run(work);
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runInOrganizationOf<TResult>(
    _invitation: Invitation,
    _actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.run(work);
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runInOrganizationOfLink<TResult>(
    _link: InvitationLink,
    _actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.run(work);
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runInOrganizationOfTransfer<TResult>(
    _transfer: OwnershipTransfer,
    _actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.run(work);
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runInOrganizationOfDeletion<TResult>(
    _deletion: OrganizationDeletion,
    _actorUserId: string,
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.run(work);
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  public runAcrossOrganizations<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.run(work);
  }

  /** Adds an account to the directory, verified or not. */
  public withAccount(userId: string, name: string, email: string, verified: boolean = true): this {
    this.tables.directory.set(userId, {
      userId,
      name,
      nameVersion: 1,
      email,
      emailVerified: verified,
      emailVersion: verified ? 2 : 1,
      twoStepVerificationEnabled: false,
      twoStepVerificationVersion: 0,
      deleted: false,
    });
    return this;
  }

  /** Turns the two-step verification of an account of the directory on, at version 3. */
  public withTwoStepVerification(userId: string): this {
    const entry: DirectoryUserState | undefined = this.tables.directory.get(userId);
    if (entry !== undefined) {
      this.tables.directory.set(userId, {
        ...entry,
        twoStepVerificationEnabled: true,
        twoStepVerificationVersion: 3,
      });
    }
    return this;
  }

  /** The events of a name appended so far. */
  public eventsNamed(name: string): RecordedEvent[] {
    return this.tables.events.filter((event: RecordedEvent) => event.name === name);
  }

  /** The instant on the clock of the fake database. */
  private databaseNow(): Date {
    if (this.databaseClock === null) {
      throw new Error('The fake database has no clock.');
    }
    return this.databaseClock.now();
  }

  /** The next id, as PostgreSQL would assign one. */
  private nextId(): string {
    this.ids += 1;
    return `00000000-0000-7000-8000-${String(this.ids).padStart(12, '0')}`;
  }

  /** Runs the work on a copy of the data, committed when it resolves. */
  private async run<TResult>(
    work: (store: OrganizationsStore) => Promise<TResult>,
  ): Promise<TResult> {
    const tables: Tables = copyOf(this.tables);
    this.onCheckout?.();
    const result: TResult = await work(this.storeOf(tables));
    this.tables = tables;
    return result;
  }

  /** The repositories and the outbox bound to a copy of the data. */
  private storeOf(tables: Tables): OrganizationsStore {
    const activeMembers = (organizationId: string): MemberState[] =>
      [...tables.members.values()].filter(
        (member: MemberState) =>
          member.organizationId === organizationId && member.removedAt === null,
      );
    const nameOf = (userId: string): string => {
      const entry: DirectoryUserState | undefined = tables.directory.get(userId);
      return entry?.deleted === true ? FORMER_MEMBER_NAME : (entry?.name ?? entry?.email ?? '');
    };
    const memberView = (member: MemberState): MemberView => ({
      id: member.id,
      userId: member.userId,
      name: nameOf(member.userId),
      email: tables.directory.get(member.userId)?.email ?? '',
      role: member.role,
      joinedAt: member.joinedAt,
      version: member.version,
      twoStepVerificationEnabled:
        tables.directory.get(member.userId)?.twoStepVerificationEnabled ?? false,
      lastActiveAt: tables.activities.get(member.id)?.lastActiveAt ?? null,
    });
    const seats = (organizationId: string): number =>
      activeMembers(organizationId).filter((member: MemberState) => takesSeat(member.role)).length;
    const matching = (organizationId: string, filters: MemberFilters): MemberState[] =>
      activeMembers(organizationId).filter((member: MemberState) => {
        const view: MemberView = memberView(member);
        return (
          (filters.roles === null || filters.roles.includes(member.role)) &&
          (filters.search === null ||
            searchKeyOf(view.name).includes(filters.search) ||
            view.email.includes(filters.search))
        );
      });
    return {
      organizations: {
        insert: (draft: OrganizationDraft): Promise<Organization> => {
          if ([...tables.organizations.values()].some((other) => other.slug === draft.slug)) {
            return Promise.reject(new SlugTakenError(draft.slug));
          }
          const state: OrganizationState = { ...draft, id: this.nextId() };
          tables.organizations.set(state.id, state);
          return Promise.resolve(Organization.restore(state));
        },
        find: (organizationId: string): Promise<Organization | null> => {
          const state: OrganizationState | undefined = tables.organizations.get(organizationId);
          return Promise.resolve(state === undefined ? null : Organization.restore(state));
        },
        findForUpdate: (organizationId: string): Promise<Organization | null> => {
          const state: OrganizationState | undefined = tables.organizations.get(organizationId);
          return Promise.resolve(state === undefined ? null : Organization.restore(state));
        },
        findForChange: (organizationId: string): Promise<Organization | null> => {
          const state: OrganizationState | undefined = tables.organizations.get(organizationId);
          return Promise.resolve(state === undefined ? null : Organization.restore(state));
        },
        update: (organization: Organization): Promise<void> => {
          const taken: boolean = [...tables.organizations.values()].some(
            (other) => other.slug === organization.snapshot.slug && other.id !== organization.id,
          );
          if (taken) {
            return Promise.reject(new SlugTakenError(organization.snapshot.slug));
          }
          tables.organizations.set(organization.id, organization.snapshot);
          return Promise.resolve();
        },
        countActiveSeats: (organizationId: string): Promise<number | null> =>
          Promise.resolve(tables.organizations.has(organizationId) ? seats(organizationId) : null),
        listOfUser: (
          userId: string,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<MyOrganizationView>> => {
          const items = [...tables.members.values()]
            .filter((member: MemberState) => member.userId === userId && member.removedAt === null)
            .flatMap((member: MemberState) => {
              const organization: OrganizationState | undefined = tables.organizations.get(
                member.organizationId,
              );
              return organization === undefined
                ? []
                : [
                    {
                      item: {
                        id: organization.id,
                        name: organization.name,
                        slug: organization.slug,
                        role: member.role,
                        memberCount: seats(organization.id),
                        plan: (
                          tables.seatEntitlements.get(organization.id) ??
                          LEGACY_FREE_SEAT_ENTITLEMENT
                        ).plan,
                        joinedAt: member.joinedAt,
                        deletion: null,
                      },
                      position: { key: searchKeyOf(organization.name), id: organization.id },
                    },
                  ];
            })
            .sort((left, right) => left.position.key.localeCompare(right.position.key));
          return Promise.resolve(pageOf(items, after, limit));
        },
      },
      members: {
        insert: (draft: MemberDraft): Promise<Member> => {
          const state: MemberState = { ...draft, id: this.nextId(), removedAt: null };
          tables.members.set(state.id, state);
          return Promise.resolve(Member.restore(state));
        },
        findActiveOfUser: (organizationId: string, userId: string): Promise<Member | null> => {
          const state: MemberState | undefined = activeMembers(organizationId).find(
            (member: MemberState) => member.userId === userId,
          );
          return Promise.resolve(state === undefined ? null : Member.restore(state));
        },
        lockActorAndTarget: (
          organizationId: string,
          actorUserId: string,
          memberId: string,
        ): Promise<readonly Member[]> =>
          Promise.resolve(
            activeMembers(organizationId)
              .filter((row: MemberState) => row.userId === actorUserId || row.id === memberId)
              .map((row: MemberState) => Member.restore(row)),
          ),
        findActiveOfAccountForUpdate: (userId: string): Promise<readonly Member[]> =>
          Promise.resolve(
            [...tables.members.values()]
              .filter(
                (member: MemberState) => member.userId === userId && member.removedAt === null,
              )
              .map((member: MemberState) => Member.restore(member)),
          ),
        listOwnedOrganizationIds: (userId: string, limit: number): Promise<readonly string[]> =>
          Promise.resolve(
            [...tables.members.values()]
              .filter(
                (member) =>
                  member.userId === userId && member.removedAt === null && member.role === 'owner',
              )
              .map(({ organizationId }) => organizationId)
              .sort()
              .slice(0, limit),
          ),
        update: (member: Member): Promise<void> => {
          tables.members.set(member.id, member.snapshot);
          if (member.snapshot.removedAt !== null) {
            tables.activities.delete(member.id);
          }
          return Promise.resolve();
        },
        recordActivity: (organizationId: string, activity: MemberActivity): Promise<boolean> => {
          const member: MemberState | undefined = tables.members.get(activity.memberId);
          if (
            member?.organizationId !== organizationId ||
            member.userId !== activity.userId ||
            member.removedAt !== null
          ) {
            return Promise.resolve(false);
          }
          const current = tables.activities.get(member.id);
          if (
            current !== undefined &&
            current.version >= activity.version &&
            current.lastActiveAt.getTime() >= activity.lastActiveAt.getTime()
          ) {
            return Promise.resolve(false);
          }
          tables.activities.set(member.id, {
            lastActiveAt: new Date(
              Math.max(current?.lastActiveAt.getTime() ?? 0, activity.lastActiveAt.getTime()),
            ),
            version: Math.max(current?.version ?? 0, activity.version),
          });
          return Promise.resolve(true);
        },
        hasActiveMemberWithEmail: (organizationId: string, email: EmailAddress): Promise<boolean> =>
          Promise.resolve(
            activeMembers(organizationId).some(
              (member: MemberState) =>
                tables.directory.get(member.userId)?.emailVerified === true &&
                tables.directory.get(member.userId)?.email === email.value,
            ),
          ),
        lockSeatAdmission: (): Promise<void> => Promise.resolve(),
        lockAccountAdmission: (): Promise<void> => Promise.resolve(),
        countSeats: (organizationId: string): Promise<number> =>
          Promise.resolve(seats(organizationId)),
        countByRole: (organizationId: string): Promise<RoleCounts> => {
          const count = (role: Role): number =>
            activeMembers(organizationId).filter((member: MemberState) => member.role === role)
              .length;
          return Promise.resolve({
            owner: count('owner'),
            admin: count('admin'),
            member: count('member'),
            guest: count('guest'),
          });
        },
        view: (organizationId: string, memberId: string): Promise<MemberView | null> => {
          const state: MemberState | undefined = activeMembers(organizationId).find(
            (member: MemberState) => member.id === memberId,
          );
          return Promise.resolve(state === undefined ? null : memberView(state));
        },
        list: (
          organizationId: string,
          filters: MemberFilters,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<MemberView>> => {
          const items = matching(organizationId, filters)
            .map((member: MemberState) => ({
              item: memberView(member),
              position: { key: searchKeyOf(nameOf(member.userId)), id: member.id },
            }))
            .sort((left, right) => left.position.key.localeCompare(right.position.key));
          return Promise.resolve(pageOf(items, after, limit));
        },
        count: (organizationId: string, filters: MemberFilters): Promise<number> =>
          Promise.resolve(matching(organizationId, filters).length),
      },
      seatEntitlements: {
        find: (organizationId: string): Promise<SeatEntitlement | null> =>
          Promise.resolve(tables.seatEntitlements.get(organizationId) ?? null),
        writeNext: (
          organizationId: string,
          expectedVersion: number,
          entitlement: SeatEntitlement,
        ): Promise<boolean> => {
          const currentVersion = tables.seatEntitlements.get(organizationId)?.version ?? 0;
          if (currentVersion !== expectedVersion || entitlement.version <= expectedVersion) {
            return Promise.resolve(false);
          }
          tables.seatEntitlements.set(organizationId, entitlement);
          return Promise.resolve(true);
        },
      },
      invitations: {
        lockPending: (): Promise<void> => Promise.resolve(),
        insertPending: (draft: InvitationDraft): Promise<Invitation | null> => {
          const exists: boolean = [...tables.invitations.values()].some(
            (other) =>
              other.organizationId === draft.organizationId &&
              other.email === draft.email &&
              other.status === 'pending',
          );
          if (exists) {
            return Promise.resolve(null);
          }
          const state: InvitationState = { ...draft, id: this.nextId() };
          tables.invitations.set(state.id, state);
          return Promise.resolve(Invitation.restore(state));
        },
        findPendingTo: (
          organizationId: string,
          email: EmailAddress,
        ): Promise<Invitation | null> => {
          const state: InvitationState | undefined = [...tables.invitations.values()].find(
            (other) =>
              other.organizationId === organizationId &&
              other.email === email.value &&
              other.status === 'pending',
          );
          return Promise.resolve(state === undefined ? null : Invitation.restore(state));
        },
        findForUpdate: (
          organizationId: string,
          invitationId: string,
        ): Promise<Invitation | null> => {
          const state: InvitationState | undefined = tables.invitations.get(invitationId);
          return Promise.resolve(
            state?.organizationId === organizationId ? Invitation.restore(state) : null,
          );
        },
        readAsActor: (
          organizationId: string,
          actorUserId: string,
          invitationId: string,
        ): Promise<ActorInvitationRead | null> => {
          const actor: MemberState | undefined = activeMembers(organizationId).find(
            (member: MemberState) => member.userId === actorUserId.toLowerCase(),
          );
          const state: InvitationState | undefined = tables.invitations.get(invitationId);
          return Promise.resolve(
            actor === undefined
              ? null
              : {
                  actorRole: actor.role,
                  invitation:
                    state?.organizationId === organizationId
                      ? {
                          invitation: Invitation.restore(state),
                          invitedBy: {
                            userId: state.invitedByUserId,
                            name: nameOf(state.invitedByUserId),
                          },
                          readAt: this.databaseNow(),
                        }
                      : null,
                },
          );
        },
        find: (invitationId: string): Promise<Invitation | null> => {
          const state: InvitationState | undefined = tables.invitations.get(invitationId);
          return Promise.resolve(state === undefined ? null : Invitation.restore(state));
        },
        update: (invitation: Invitation): Promise<void> => {
          tables.invitations.set(invitation.id, invitation.snapshot);
          return Promise.resolve();
        },
        listPending: (
          organizationId: string,
          now: Date,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<InvitationView>> => {
          const items = [...tables.invitations.values()]
            .filter(
              (other) => other.organizationId === organizationId && other.status === 'pending',
            )
            .sort((left, right) => right.sentAt.getTime() - left.sentAt.getTime())
            .map((state: InvitationState) => ({
              item: {
                id: state.id,
                email: state.email,
                role: state.role,
                invitedBy: { userId: state.invitedByUserId, name: nameOf(state.invitedByUserId) },
                status: Invitation.pendingStatusAt(state.expiresAt, now),
                sentAt: state.sentAt,
                expiresAt: state.expiresAt,
                version: state.version,
              },
              position: { key: state.sentAt.toISOString(), id: state.id },
            }));
          return Promise.resolve(pageOf(items, after, limit));
        },
        countPending: (organizationId: string): Promise<number> =>
          Promise.resolve(
            [...tables.invitations.values()].filter(
              (other) => other.organizationId === organizationId && other.status === 'pending',
            ).length,
          ),
        listReceived: (
          email: EmailAddress,
          now: Date,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<ReceivedInvitationView>> => {
          const items = [...tables.invitations.values()]
            .filter(
              (other) =>
                other.email === email.value &&
                other.status === 'pending' &&
                other.expiresAt.getTime() > now.getTime(),
            )
            .flatMap((state: InvitationState) => {
              const organization: OrganizationState | undefined = tables.organizations.get(
                state.organizationId,
              );
              return organization === undefined
                ? []
                : [
                    {
                      item: {
                        id: state.id,
                        organization: {
                          id: organization.id,
                          name: organization.name,
                          slug: organization.slug,
                          description: organization.description,
                          memberCount: seats(organization.id),
                        },
                        role: state.role,
                        invitedBy: {
                          userId: state.invitedByUserId,
                          name: nameOf(state.invitedByUserId),
                        },
                        expiresAt: state.expiresAt,
                      },
                      position: { key: state.sentAt.toISOString(), id: state.id },
                    },
                  ];
            });
          return Promise.resolve(pageOf(items, after, limit));
        },
      },
      invitationBatchReplays: {
        findLive: (
          key: InvitationBatchReplayKey,
          request: InvitationBatchRequest,
        ): Promise<StoredInvitationBatch | null> => {
          // A read of PostgreSQL under READ COMMITTED sees what other runs committed meanwhile.
          const stored: StoredReplay | undefined =
            tables.replays.get(replayKeyOf(key)) ?? this.tables.replays.get(replayKeyOf(key));
          return Promise.resolve(
            stored === undefined || stored.expiresAt.getTime() <= this.databaseNow().getTime()
              ? null
              : {
                  state: stored.state,
                  sameRequest: stored.request === request.canonical,
                  invitations: stored.invitations,
                  actorRole:
                    activeMembers(key.organizationId).find(
                      (member: MemberState) => member.userId === key.actorUserId.toLowerCase(),
                    )?.role ?? null,
                },
          );
        },
        lockOrganization: (): Promise<void> => Promise.resolve(),
        tryLockBudget: (): Promise<boolean> => {
          // One request at a time in these tests: the lock of PostgreSQL is proven by the
          // integration tests; `busyReservationLocks` stands for another admission holding it.
          this.reservationLocks += 1;
          if (this.busyReservationLocks > 0) {
            this.busyReservationLocks -= 1;
            return Promise.resolve(false);
          }
          return Promise.resolve(true);
        },
        usage: (organizationId: string, budget: number): Promise<KeyedInvitationBatchUsage> => {
          // Reservations are visible as soon as they are written, records once committed. A
          // reservation past its lease is abandoned: reclaimed, and never counted.
          const now: Date = this.databaseNow();
          for (const [claim, entry] of [...this.tables.replays]) {
            if (
              entry.organizationId === organizationId &&
              entry.state === 'reserved' &&
              entry.expiresAt.getTime() <= now.getTime()
            ) {
              this.tables.replays.delete(claim);
              tables.replays.delete(claim);
            }
          }
          const live: StoredReplay[] = [...this.tables.replays.values()].filter(
            (entry: StoredReplay) =>
              entry.organizationId === organizationId && entry.expiresAt.getTime() > now.getTime(),
          );
          const running: number = Math.min(
            budget,
            live.filter((entry: StoredReplay) => entry.state === 'reserved').length,
          );
          return Promise.resolve({
            running,
            newestStoredExpiries: live
              .filter((entry: StoredReplay) => entry.state === 'committed')
              .map((entry: StoredReplay) => entry.expiresAt)
              .sort((left: Date, right: Date) => right.getTime() - left.getTime())
              .slice(0, keyedInvitationBatchStoredToRead(budget, running)),
            readAt: now,
          });
        },
        reserve: (
          key: InvitationBatchReplayKey,
          request: InvitationBatchRequest,
        ): Promise<string | null> => {
          // The primary key decides at once, whatever transaction wrote the row: the reservation is
          // visible to every other run as soon as it is written.
          const claim: string = replayKeyOf(key);
          const now: Date = this.databaseNow();
          const current: StoredReplay | undefined =
            this.tables.replays.get(claim) ?? tables.replays.get(claim);
          if (current !== undefined && current.expiresAt.getTime() > now.getTime()) {
            return Promise.resolve(null);
          }
          this.leases += 1;
          const reservation: StoredReplay = {
            organizationId: key.organizationId,
            request: request.canonical,
            state: 'reserved',
            leaseId: `lease-${String(this.leases)}`,
            invitations: [],
            expiresAt: new Date(now.getTime() + INVITATION_BATCH_LEASE_MS),
          };
          tables.replays.set(claim, reservation);
          this.tables.replays.set(claim, reservation);
          return Promise.resolve(reservation.leaseId);
        },
        bound: (key: InvitationBatchReplayKey, leaseId: string): Promise<LeaseDeadline | null> => {
          const current: StoredReplay | undefined = tables.replays.get(replayKeyOf(key));
          return Promise.resolve(
            current?.state === 'reserved' &&
              current.leaseId === leaseId &&
              this.databaseNow().getTime() <
                current.expiresAt.getTime() - INVITATION_BATCH_COMMIT_MARGIN_MS
              ? {
                  governsStatements: this.leaseGovernsTimeouts,
                  governsIdle: this.leaseGovernsTimeouts,
                }
              : null,
          );
        },
        complete: (
          key: InvitationBatchReplayKey,
          leaseId: string,
          replay: InvitationBatchReplay,
        ): Promise<boolean> => {
          if (this.failReplayRecords) {
            return Promise.reject(new Error('The replay record could not be written.'));
          }
          this.beforeComplete?.();
          const now: Date = this.databaseNow();
          const claim: string = replayKeyOf(key);
          const others: string[] = [...tables.replays]
            .filter(
              ([stored, entry]) =>
                stored !== claim &&
                entry.organizationId === key.organizationId &&
                entry.expiresAt.getTime() <= now.getTime(),
            )
            .map(([stored]) => stored)
            .slice(0, 10);
          for (const stored of others) {
            tables.replays.delete(stored);
          }
          const current: StoredReplay | undefined = tables.replays.get(claim);
          if (
            current?.state !== 'reserved' ||
            current.leaseId !== leaseId ||
            now.getTime() > current.expiresAt.getTime() - INVITATION_BATCH_COMMIT_MARGIN_MS
          ) {
            return Promise.resolve(false);
          }
          tables.replays.set(claim, {
            organizationId: key.organizationId,
            request: replay.request.canonical,
            state: 'committed',
            leaseId: null,
            invitations: replay.invitations,
            expiresAt: invitationBatchReplayExpiresAt(now),
          });
          return Promise.resolve(true);
        },
        release: (key: InvitationBatchReplayKey, leaseId: string): Promise<void> => {
          const claim: string = replayKeyOf(key);
          const current: StoredReplay | undefined = tables.replays.get(claim);
          if (current?.state === 'reserved' && current.leaseId === leaseId) {
            tables.replays.delete(claim);
          }
          return Promise.resolve();
        },
      },
      organizationCreationReplays: {
        findLive: (
          key: OrganizationCreationReplayKey,
          request: OrganizationCreationRequest,
        ): Promise<StoredOrganizationCreation | null> => {
          // A read of PostgreSQL under READ COMMITTED sees what other runs committed meanwhile.
          const claim: string = creationReplayKeyOf(key);
          const stored: StoredCreationReplay | undefined =
            tables.creationReplays.get(claim) ?? this.tables.creationReplays.get(claim);
          return Promise.resolve(
            stored === undefined || stored.expiresAt.getTime() <= this.databaseNow().getTime()
              ? null
              : {
                  state: stored.state,
                  sameRequest: stored.request === request.canonical,
                  answer: stored.answer,
                },
          );
        },
        tryLockBudget: (): Promise<boolean> => {
          // One request at a time in these tests: the lock of PostgreSQL is proven by the
          // integration tests; `busyReservationLocks` stands for another admission holding it.
          this.reservationLocks += 1;
          if (this.busyReservationLocks > 0) {
            this.busyReservationLocks -= 1;
            return Promise.resolve(false);
          }
          return Promise.resolve(true);
        },
        usage: (actorUserId: string, budget: number): Promise<KeyedOrganizationCreationUsage> => {
          // Reservations are visible as soon as they are written, records once committed. A
          // reservation past its lease is abandoned: reclaimed, and never counted.
          const now: Date = this.databaseNow();
          const actor: string = actorUserId.toLowerCase();
          for (const [claim, entry] of [...this.tables.creationReplays]) {
            if (
              entry.actorUserId === actor &&
              entry.state === 'reserved' &&
              entry.expiresAt.getTime() <= now.getTime()
            ) {
              this.tables.creationReplays.delete(claim);
              tables.creationReplays.delete(claim);
            }
          }
          const live: StoredCreationReplay[] = [...this.tables.creationReplays.values()].filter(
            (entry: StoredCreationReplay) =>
              entry.actorUserId === actor && entry.expiresAt.getTime() > now.getTime(),
          );
          const running: number = Math.min(
            budget,
            live.filter((entry: StoredCreationReplay) => entry.state === 'reserved').length,
          );
          return Promise.resolve({
            running,
            newestStoredExpiries: live
              .filter((entry: StoredCreationReplay) => entry.state === 'committed')
              .map((entry: StoredCreationReplay) => entry.expiresAt)
              .sort((left: Date, right: Date) => right.getTime() - left.getTime())
              .slice(0, keyedOrganizationCreationStoredToRead(budget, running)),
            readAt: now,
          });
        },
        reserve: (
          key: OrganizationCreationReplayKey,
          request: OrganizationCreationRequest,
        ): Promise<string | null> => {
          // The primary key decides at once, whatever transaction wrote the row: the reservation is
          // visible to every other run as soon as it is written.
          const claim: string = creationReplayKeyOf(key);
          const now: Date = this.databaseNow();
          const current: StoredCreationReplay | undefined =
            this.tables.creationReplays.get(claim) ?? tables.creationReplays.get(claim);
          if (current !== undefined && current.expiresAt.getTime() > now.getTime()) {
            return Promise.resolve(null);
          }
          this.leases += 1;
          const reservation: StoredCreationReplay = {
            actorUserId: key.actorUserId.toLowerCase(),
            request: request.canonical,
            state: 'reserved',
            leaseId: `lease-${String(this.leases)}`,
            answer: null,
            expiresAt: new Date(now.getTime() + KEYED_ORGANIZATION_CREATION_LEASE_MS),
          };
          tables.creationReplays.set(claim, reservation);
          this.tables.creationReplays.set(claim, reservation);
          return Promise.resolve(reservation.leaseId);
        },
        bound: (
          key: OrganizationCreationReplayKey,
          leaseId: string,
        ): Promise<LeaseDeadline | null> => {
          const current: StoredCreationReplay | undefined = tables.creationReplays.get(
            creationReplayKeyOf(key),
          );
          return Promise.resolve(
            current?.state === 'reserved' &&
              current.leaseId === leaseId &&
              this.databaseNow().getTime() <
                current.expiresAt.getTime() - KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS
              ? {
                  governsStatements: this.leaseGovernsTimeouts,
                  governsIdle: this.leaseGovernsTimeouts,
                }
              : null,
          );
        },
        isolate: async <TResult>(work: () => Promise<TResult>): Promise<TResult> => {
          // A savepoint: what the work wrote goes when it throws, the transaction goes on.
          const savepoint: Tables = copyOf(tables);
          try {
            return await work();
          } catch (error) {
            Object.assign(tables, savepoint);
            throw error;
          }
        },
        complete: (
          key: OrganizationCreationReplayKey,
          leaseId: string,
          request: OrganizationCreationRequest,
          answer: KeyedCreationAnswer,
        ): Promise<boolean> => {
          if (this.failReplayRecords) {
            return Promise.reject(new Error('The replay record could not be written.'));
          }
          this.beforeComplete?.();
          const now: Date = this.databaseNow();
          const claim: string = creationReplayKeyOf(key);
          const current: StoredCreationReplay | undefined = tables.creationReplays.get(claim);
          if (
            current?.state !== 'reserved' ||
            current.leaseId !== leaseId ||
            now.getTime() >
              current.expiresAt.getTime() - KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS
          ) {
            return Promise.resolve(false);
          }
          tables.creationReplays.set(claim, {
            actorUserId: current.actorUserId,
            request: request.canonical,
            state: 'committed',
            leaseId: null,
            answer,
            expiresAt: new Date(
              current.expiresAt.getTime() + KEYED_ORGANIZATION_CREATION_REPLAY_MS,
            ),
          });
          return Promise.resolve(true);
        },
        release: (key: OrganizationCreationReplayKey, leaseId: string): Promise<void> => {
          const claim: string = creationReplayKeyOf(key);
          const current: StoredCreationReplay | undefined = tables.creationReplays.get(claim);
          if (current?.state === 'reserved' && current.leaseId === leaseId) {
            tables.creationReplays.delete(claim);
          }
          return Promise.resolve();
        },
        purgeExpired: (limit: number): Promise<number> => {
          const now: number = this.databaseNow().getTime();
          const expired: string[] = [...tables.creationReplays]
            .filter(([, entry]) => entry.expiresAt.getTime() <= now)
            .map(([claim]) => claim)
            .slice(0, limit);
          for (const claim of expired) {
            tables.creationReplays.delete(claim);
          }
          return Promise.resolve(expired.length);
        },
      },
      invitationEmails: {
        lockUsage: (organizationId: string, windowStart: Date): Promise<InvitationEmailUsage> => {
          tables.invitationEmails = tables.invitationEmails.filter(
            (entry: RecordedEmail) =>
              entry.organizationId !== organizationId ||
              entry.sentAt.getTime() > windowStart.getTime(),
          );
          const counted: RecordedEmail[] = tables.invitationEmails.filter(
            (entry: RecordedEmail) => entry.organizationId === organizationId,
          );
          const oldest: number = Math.min(
            ...counted.map((entry: RecordedEmail) => entry.sentAt.getTime()),
          );
          return Promise.resolve({
            count: counted.length,
            oldestSentAt: counted.length === 0 ? null : new Date(oldest),
          });
        },
        lockSenderUsage: (senderId: string, windowStart: Date): Promise<InvitationEmailUsage> => {
          if (this.cancelSenderLocks > 0) {
            // The server cancels the wait for the lock on a timeout of the transaction.
            this.cancelSenderLocks -= 1;
            const cancelled: Error = new Error('canceling statement due to statement timeout');
            this.cancellations.add(cancelled);
            return Promise.reject(cancelled);
          }
          tables.senderEmails = tables.senderEmails.filter(
            (entry) => entry.senderId !== senderId || entry.sentAt > windowStart,
          );
          const counted = tables.senderEmails.filter((entry) => entry.senderId === senderId);
          const oldest = Math.min(...counted.map((entry) => entry.sentAt.getTime()));
          return Promise.resolve({
            count: counted.length,
            oldestSentAt: counted.length === 0 ? null : new Date(oldest),
          });
        },
        record: (invitation: Invitation, senderId: string): Promise<void> => {
          tables.invitationEmails.push({
            organizationId: invitation.snapshot.organizationId,
            invitationId: invitation.id,
            sentAt: invitation.snapshot.sentAt,
          });
          tables.senderEmails.push({ senderId, sentAt: invitation.snapshot.sentAt });
          return Promise.resolve();
        },
      },
      directory: {
        find: (userId: string): Promise<DirectoryUser | null> => {
          const state: DirectoryUserState | undefined = tables.directory.get(userId);
          return Promise.resolve(state === undefined ? null : DirectoryUser.restore(state));
        },
        findForShare: (userId: string): Promise<DirectoryUser | null> => {
          const state: DirectoryUserState | undefined = tables.directory.get(userId);
          return Promise.resolve(state === undefined ? null : DirectoryUser.restore(state));
        },
        lock: (userId: string): Promise<DirectoryUser> => {
          const state: DirectoryUserState | undefined = tables.directory.get(userId);
          return Promise.resolve(
            state === undefined ? DirectoryUser.unknown(userId) : DirectoryUser.restore(state),
          );
        },
        findForUpdate: (userId: string): Promise<DirectoryUser | null> => {
          const state = tables.directory.get(userId);
          return Promise.resolve(state === undefined ? null : DirectoryUser.restore(state));
        },
        findDeletionAttempt: (userId: string): Promise<string | null> =>
          Promise.resolve(tables.deletionAttempts.get(userId) ?? null),
        reserveDeletion: (userId: string, attemptId: string): Promise<void> => {
          tables.deletionAttempts.set(userId, attemptId);
          return Promise.resolve();
        },
        save: (user: DirectoryUser): Promise<void> => {
          if (user.isDeleted) tables.deletionAttempts.delete(user.userId);
          tables.directory.set(user.userId, user.snapshot);
          return Promise.resolve();
        },
      },
      events: {
        organizationDeletionScheduled: (
          organization: Organization,
          deletion: OrganizationDeletion,
          actorUserId: string,
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.deletion-scheduled.v1',
            payload: {
              organizationId: organization.id,
              actorUserId,
              deletionId: deletion.id,
              deletionSequence: organization.snapshot.deletionSequence,
            },
          });
          return Promise.resolve();
        },
        organizationDeletionCancelled: (
          organization: Organization,
          deletion: OrganizationDeletion,
          actorUserId: string,
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.deletion-cancelled.v1',
            payload: {
              organizationId: organization.id,
              actorUserId,
              deletionId: deletion.id,
              deletionSequence: organization.snapshot.deletionSequence,
            },
          });
          return Promise.resolve();
        },
        organizationDeleted: (
          organization: Organization,
          deletion: OrganizationDeletion,
        ): Promise<Date> => {
          tables.events.push({
            name: 'organization.deleted.v1',
            payload: {
              organizationId: organization.id,
              deletionId: deletion.id,
              deletionSequence: organization.snapshot.deletionSequence,
            },
          });
          return Promise.resolve(this.databaseNow());
        },
        organizationCreated: (organization: Organization): Promise<void> => {
          tables.events.push({
            name: 'organization.created.v1',
            payload: { ...organization.snapshot },
          });
          return Promise.resolve();
        },
        organizationUpdated: (
          organization: Organization,
          changed: readonly string[],
          actorUserId: string,
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.updated.v1',
            payload: { ...organization.snapshot, changed, actorUserId },
          });
          return Promise.resolve();
        },
        memberJoined: (member: Member, invitationLinkId?: string): Promise<void> => {
          tables.events.push({
            name: 'member.joined.v1',
            payload: {
              ...member.snapshot,
              ...(invitationLinkId === undefined ? {} : { invitationLinkId }),
            },
          });
          return Promise.resolve();
        },
        ownershipTransferRequested: (
          transfer: OwnershipTransfer,
          facts: TransferRequestFacts,
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.ownership-transfer-requested.v1',
            payload: { ...transfer.snapshot, ...facts },
          });
          return Promise.resolve();
        },
        ownershipTransferCancelled: (
          transfer: OwnershipTransfer,
          actor: TransferEventActor,
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.ownership-transfer-cancelled.v1',
            payload: { ...transfer.snapshot, actor },
          });
          return Promise.resolve();
        },
        ownershipTransferred: (
          organization: Organization,
          transfer: OwnershipTransfer,
          newOwner: Member,
          previousOwner: Member,
          newOwnerPreviousRole: 'admin' | 'member',
        ): Promise<void> => {
          tables.events.push({
            name: 'organization.ownership-transferred.v1',
            payload: {
              organizationId: organization.id,
              version: organization.snapshot.version,
              transferId: transfer.id,
              newOwner: { ...newOwner.snapshot, previousRole: newOwnerPreviousRole },
              previousOwner: { ...previousOwner.snapshot },
            },
          });
          return Promise.resolve();
        },
        memberRoleChanged: (
          member: Member,
          previousRole: Role,
          actorUserId: string,
        ): Promise<void> => {
          tables.events.push({
            name: 'member.role-changed.v1',
            payload: { ...member.snapshot, previousRole, actorUserId },
          });
          return Promise.resolve();
        },
        memberRemoved: (member: Member, actorUserId: string): Promise<void> => {
          tables.events.push({
            name: 'member.removed.v1',
            payload: { ...member.snapshot, actorUserId },
          });
          return Promise.resolve();
        },
        memberRemovedBySystem: (member: Member): Promise<void> => {
          tables.events.push({
            name: 'member.removed.v1',
            payload: { ...member.snapshot, actor: 'system' },
          });
          return Promise.resolve();
        },
        invitationIssued: (invitation: Invitation, mail: InvitationMail): Promise<void> => {
          tables.events.push({
            name: 'invitation.issued.v1',
            payload: { ...invitation.snapshot, ...mail },
          });
          return Promise.resolve();
        },
      },
      audit: {
        holdNames: (userIds: readonly string[]): Promise<void> => {
          tables.heldNames.push([...userIds]);
          return Promise.resolve();
        },
        record: (entry: AuditEntryDraft): Promise<void> => {
          tables.audit.push(entry);
          return Promise.resolve();
        },
      },
      auditLog: {
        page: (): Promise<Page<AuditEntryView>> => Promise.resolve({ items: [], next: null }),
        precedesStart: (instant: string): Promise<boolean> =>
          Promise.resolve(instant < '2026-01-01T00:00:00Z'),
      },
      invitationLinks: {
        lockSlot: (organizationId: string): Promise<StoredInvitationLink | null> =>
          Promise.resolve(storedLinkOf(tables.links.get(organizationId))),
        find: (organizationId: string): Promise<StoredInvitationLink | null> =>
          Promise.resolve(storedLinkOf(tables.links.get(organizationId))),
        replace: (
          draft: InvitationLinkDraft,
          token: IssuedInvitationLinkToken,
        ): Promise<StoredInvitationLink> => {
          const state: InvitationLinkState = { ...draft, id: this.nextId() };
          tables.links.set(draft.organizationId, {
            state,
            digest: token.digest,
            sealedToken: token.sealedToken,
          });
          return Promise.resolve({
            link: InvitationLink.restore(state),
            sealedToken: token.sealedToken,
          });
        },
        disable: (organizationId: string): Promise<void> => {
          tables.links.delete(organizationId);
          return Promise.resolve();
        },
        locate: (digest: string): Promise<InvitationLink | null> => {
          const found = [...tables.links.values()].find((link) => link.digest === digest);
          return Promise.resolve(found === undefined ? null : InvitationLink.restore(found.state));
        },
      },
      ownershipTransfers: {
        saveRecipientVersion: (transfer: OwnershipTransfer): Promise<void> => {
          tables.transfers.set(transfer.id, transfer.snapshot);
          return Promise.resolve();
        },
        insert: (draft: OwnershipTransferDraft): Promise<OwnershipTransfer> => {
          const state: OwnershipTransferState = { ...draft, id: this.nextId() };
          tables.transfers.set(state.id, state);
          return Promise.resolve(OwnershipTransfer.restore(state));
        },
        update: (transfer: OwnershipTransfer): Promise<void> => {
          tables.transfers.set(transfer.id, transfer.snapshot);
          return Promise.resolve();
        },
        findLatest: (organizationId: string): Promise<OwnershipTransfer | null> => {
          const latest = [...tables.transfers.values()]
            .filter((state) => state.organizationId === organizationId)
            .sort(
              (a, b) => b.requestedAt.getTime() - a.requestedAt.getTime() || (a.id < b.id ? 1 : -1),
            )
            .at(0);
          return Promise.resolve(latest === undefined ? null : OwnershipTransfer.restore(latest));
        },
        findPending: (organizationId: string): Promise<OwnershipTransfer | null> => {
          const pending = [...tables.transfers.values()].find(
            (state) => state.organizationId === organizationId && state.status === 'pending',
          );
          return Promise.resolve(pending === undefined ? null : OwnershipTransfer.restore(pending));
        },
        findPendingOfRecipientForUpdate: (
          organizationId: string,
          memberId: string,
        ): Promise<OwnershipTransfer | null> => {
          const pending = [...tables.transfers.values()].find(
            (state) =>
              state.organizationId === organizationId &&
              state.status === 'pending' &&
              state.toMemberId === memberId,
          );
          return Promise.resolve(pending === undefined ? null : OwnershipTransfer.restore(pending));
        },
        findForUpdate: (
          organizationId: string,
          transferId: string,
        ): Promise<OwnershipTransfer | null> => {
          const state = tables.transfers.get(transferId);
          return Promise.resolve(
            state?.organizationId === organizationId ? OwnershipTransfer.restore(state) : null,
          );
        },
        locate: (transferId: string): Promise<OwnershipTransfer | null> => {
          const state = tables.transfers.get(transferId);
          return Promise.resolve(state === undefined ? null : OwnershipTransfer.restore(state));
        },
        listReceived: (
          userId: string,
          now: Date,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<ReceivedOwnershipTransferView>> => {
          const items = [...tables.transfers.values()]
            .filter(
              (state) =>
                state.toUserId === userId.toLowerCase() &&
                state.status === 'pending' &&
                state.expiresAt.getTime() > now.getTime(),
            )
            .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())
            .map((state) => {
              const organization = tables.organizations.get(state.organizationId);
              return {
                item: {
                  id: state.id,
                  organization: {
                    id: state.organizationId,
                    name: organization?.name ?? '',
                    slug: organization?.slug ?? '',
                  },
                  requestedBy: {
                    userId: state.fromUserId,
                    name: tables.directory.get(state.fromUserId)?.name ?? null,
                  },
                  expiresAt: state.expiresAt,
                },
                position: { key: state.requestedAt.toISOString(), id: state.id },
              };
            });
          return Promise.resolve(pageOf(items, after, limit));
        },
      },
      organizationDeletions: {
        lockTransitions: (): Promise<void> => Promise.resolve(),
        tryLockTransitions: (): Promise<boolean> => Promise.resolve(true),
        insert: (draft: OrganizationDeletionDraft): Promise<OrganizationDeletion> => {
          const state: OrganizationDeletionState = { ...draft, id: this.nextId() };
          tables.deletions.set(state.id, state);
          return Promise.resolve(OrganizationDeletion.restore(state));
        },
        findPending: (organizationId: string): Promise<OrganizationDeletion | null> => {
          const state = [...tables.deletions.values()].find(
            (deletion) =>
              deletion.organizationId === organizationId && deletion.status === 'pending',
          );
          return Promise.resolve(state === undefined ? null : OrganizationDeletion.restore(state));
        },
        findForUpdate: (
          organizationId: string,
          deletionId: string,
        ): Promise<OrganizationDeletion | null> => {
          const state = tables.deletions.get(deletionId);
          return Promise.resolve(
            state?.organizationId === organizationId ? OrganizationDeletion.restore(state) : null,
          );
        },
        locate: (deletionId: string): Promise<OrganizationDeletion | null> => {
          const state = tables.deletions.get(deletionId);
          return Promise.resolve(state === undefined ? null : OrganizationDeletion.restore(state));
        },
        update: (deletion: OrganizationDeletion): Promise<void> => {
          tables.deletions.set(deletion.id, deletion.snapshot);
          return Promise.resolve();
        },
        listOwned: (
          ownerUserId: string,
          now: Date,
          after: PagePosition | null,
          limit: number,
        ): Promise<Page<OwnedOrganizationDeletionView>> => {
          const items = [...tables.deletions.values()]
            .filter(
              (deletion) =>
                deletion.ownerUserId === ownerUserId &&
                deletion.status === 'pending' &&
                deletion.deleteAt.getTime() > now.getTime(),
            )
            .flatMap((deletion) => {
              const organization = tables.organizations.get(deletion.organizationId);
              return organization === undefined
                ? []
                : [
                    {
                      item: {
                        id: deletion.id,
                        organizationId: organization.id,
                        name: organization.name,
                        slug: organization.slug,
                        deleteAt: deletion.deleteAt,
                      },
                      position: { key: deletion.deleteAt.toISOString(), id: deletion.id },
                    },
                  ];
            })
            .sort((left, right) => left.position.key.localeCompare(right.position.key));
          return Promise.resolve(pageOf(items, after, limit));
        },
        listPending: (
          after: string | null,
          limit: number,
        ): Promise<Page<PendingOrganizationDeletionView>> => {
          const items = [...tables.deletions.values()]
            .filter(
              (deletion) =>
                deletion.status === 'pending' &&
                (after === null || deletion.organizationId > after),
            )
            .flatMap((deletion) => {
              const organization = tables.organizations.get(deletion.organizationId);
              return organization === undefined
                ? []
                : [
                    {
                      item: {
                        organizationId: deletion.organizationId,
                        deletionSequence: organization.deletionSequence,
                        deletionId: deletion.id,
                        deleteAt: deletion.deleteAt,
                      },
                      position: { key: '', id: deletion.organizationId },
                    },
                  ];
            })
            .sort((left, right) => left.position.id.localeCompare(right.position.id));
          return Promise.resolve(pageOf(items, null, limit));
        },
        lookupStates: (ids: readonly string[]): Promise<OrganizationDeletionStatesModel> => {
          const items: OrganizationDeletionStateModel[] = [];
          const unknown: string[] = [];
          for (const id of ids) {
            const organization = tables.organizations.get(id);
            if (organization !== undefined && organization.lifecycle !== 'deleted') {
              const pending = [...tables.deletions.values()].find(
                (deletion) => deletion.organizationId === id && deletion.status === 'pending',
              );
              if (organization.lifecycle === 'active' && pending === undefined) {
                items.push({
                  organizationId: id,
                  status: 'active',
                  deletionSequence: organization.deletionSequence,
                  pendingDeletion: null,
                });
              } else if (
                organization.lifecycle === 'deletion-scheduled' &&
                pending !== undefined &&
                organization.deletionSequence >= 1
              ) {
                items.push({
                  organizationId: id,
                  status: 'pending-deletion',
                  deletionSequence: organization.deletionSequence,
                  pendingDeletion: {
                    deletionId: pending.id,
                    deleteAt: pending.deleteAt,
                  },
                });
              } else {
                throw new Error('The organization deletion state is inconsistent.');
              }
            } else {
              const tombstone = tables.tombstones.get(id);
              if (tombstone === undefined) unknown.push(id);
              else
                items.push({
                  organizationId: id,
                  status: 'deleted',
                  deletionSequence: tombstone.deletionSequence,
                  pendingDeletion: null,
                });
            }
          }
          return Promise.resolve({ items, unknown });
        },
        claimDue: (now: Date): Promise<OrganizationDeletion | null> => {
          const state = [...tables.deletions.values()]
            .filter(
              (deletion) =>
                deletion.status === 'pending' && deletion.deleteAt.getTime() <= now.getTime(),
            )
            .sort((left, right) => left.deleteAt.getTime() - right.deleteAt.getTime())[0];
          return Promise.resolve(state === undefined ? null : OrganizationDeletion.restore(state));
        },
      },
      deletedOrganizations: {
        record: (tombstone: DeletedOrganizationView): Promise<void> => {
          tables.tombstones.set(tombstone.organizationId, tombstone);
          return Promise.resolve();
        },
        wasDeleted: (organizationId: string): Promise<boolean> =>
          Promise.resolve(tables.tombstones.has(organizationId)),
        list: (): Promise<DeletedOrganizationPage> =>
          Promise.resolve({ items: [...tables.tombstones.values()], next: null }),
        claimErasure: (): Promise<string | null> => Promise.resolve(null),
        eraseBatch: (): Promise<number> => Promise.resolve(0),
        completeErasure: (): Promise<void> => Promise.resolve(),
      },
      requestReplays: {
        lockKey: (): Promise<boolean> => Promise.resolve(true),
        recentWrites: (): Promise<{ count: number; oldest: Date | null }> =>
          Promise.resolve(this.recentReplayWrites),
        findLive: (scope: ReplayScope, request: string): Promise<ReplayRecord | null> => {
          const stored = tables.requestReplays.get(requestReplayKeyOf(scope));
          return Promise.resolve(
            stored === undefined || stored.expiresAt.getTime() <= this.databaseNow().getTime()
              ? null
              : {
                  sameRequest: stored.request === request,
                  resourceId: stored.resourceId,
                  response: stored.response,
                },
          );
        },
        record: (
          scope: ReplayScope,
          request: string,
          resourceId: string,
          response: string,
        ): Promise<void> => {
          tables.requestReplays.set(requestReplayKeyOf(scope), {
            request,
            resourceId,
            response,
            expiresAt: new Date(this.databaseNow().getTime() + 86_400_000),
          });
          return Promise.resolve();
        },
        purgeExpired: (limit: number): Promise<number> => {
          const now: number = this.databaseNow().getTime();
          const expired: string[] = [...tables.requestReplays.entries()]
            .filter(([, record]) => record.expiresAt.getTime() < now)
            .slice(0, limit)
            .map(([key]) => key);
          for (const key of expired) tables.requestReplays.delete(key);
          return Promise.resolve(expired.length);
        },
      },
    };
  }
  // #endregion
}

/** A clock that stays on an instant until a spec moves it. */
export class FixedClock implements Clock {
  // #region Properties
  /** The current instant, in milliseconds. */
  private instant: number;
  // #endregion

  // #region Constructor
  /** Starts the clock at an ISO 8601 instant. */
  public constructor(iso: string) {
    this.instant = Date.parse(iso);
  }
  // #endregion

  // #region Methods
  /** Returns the current instant. */
  public now(): Date {
    return new Date(this.instant);
  }

  /** Moves the clock forward. */
  public advance(milliseconds: number): void {
    this.instant += milliseconds;
  }
  // #endregion
}

/** Parses an address of the specs. */
export function address(raw: string): EmailAddress {
  return EmailAddress.parse(raw);
}
