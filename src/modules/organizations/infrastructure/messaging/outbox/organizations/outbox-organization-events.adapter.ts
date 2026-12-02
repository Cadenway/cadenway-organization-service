import { eventSchemas } from '@cadenway/contracts/events/organization-service';
import type { TransactionScope } from '@cadenway/nest-common/database';
import type { OutboxWriter } from '@cadenway/nest-messaging/outbox';

import type { InvitationMail } from '../../../../application/models/invitations/invitation-mail.model.js';
import type { TransferEventActor } from '../../../../application/models/ownership-transfers/transfer-event-actor.model.js';
import type { TransferRequestFacts } from '../../../../application/models/ownership-transfers/transfer-request-facts.model.js';
import type { OwnershipTransfer } from '../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferState } from '../../../../domain/value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import type { OrganizationEvents } from '../../../../application/ports/outbound/messaging/organizations/organization-events.port.js';
import type { Invitation } from '../../../../domain/aggregates/invitation/invitation.aggregate.js';
import type { Member } from '../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OrganizationDeletion } from '../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { InvitationState } from '../../../../domain/value-objects/invitations/invitation-state.value-object.js';
import type { MemberState } from '../../../../domain/value-objects/members/member-state.value-object.js';
import type { Role } from '../../../../domain/value-objects/members/role.value-object.js';
import type { OrganizationField } from '../../../../domain/value-objects/organizations/organization-field.value-object.js';
import type { OrganizationState } from '../../../../domain/value-objects/organizations/organization-state.value-object.js';

/**
 * Constant SYSTEM_ACTOR
 *
 * @description
 * The actor of the events this service emits on its own, without a person acting: the removals of
 * the memberships of a deleted account (`member.removed.v1` in `asyncapi/organization-service.yaml`)
 * and the final deletion of an organization (`organization.deleted.v1`).
 *
 * @type {{ readonly type: 'system'; readonly id: string }}
 */
const SYSTEM_ACTOR: { readonly type: 'system'; readonly id: string } = {
  type: 'system',
  id: 'organization-service',
};

/**
 * Class OutboxOrganizationEvents
 *
 * @description
 * `OrganizationEvents` on the outbox of `@cadenway/nest-messaging`, in the transaction of its unit
 * of work, validated with the schemas of `@cadenway/contracts/events/organization-service`. Every
 * event carries its organization, so it is appended in the tenant transaction of that organization
 * or, for a creation, in the system transaction that creates it. None is restricted: the
 * invitation id of `invitation.issued.v1` is not a capability (decision 5 of P2b).
 */
export class OutboxOrganizationEvents implements OrganizationEvents {
  // #region Properties
  /**
   * Property transaction
   *
   * @description
   * The transaction the events are appended in.
   *
   * @type {TransactionScope}
   * @readonly
   */
  private readonly transaction: TransactionScope;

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
   * Property onAppend
   *
   * @description
   * Called after each append, so the unit of work wakes the relay once it commits.
   *
   * @type {() => void}
   * @readonly
   */
  private readonly onAppend: () => void;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the events to a transaction.
   *
   * @param {TransactionScope} transaction - The transaction the events are appended in.
   * @param {OutboxWriter} outbox - The outbox writer of the kit.
   * @param {() => void} onAppend - Called after each append.
   * @constructor
   */
  public constructor(transaction: TransactionScope, outbox: OutboxWriter, onAppend: () => void) {
    this.transaction = transaction;
    this.outbox = outbox;
    this.onAppend = onAppend;
  }
  // #endregion

  // #region Methods
  /**
   * Method organizationCreated
   *
   * @description
   * Appends `organization.created.v1`; its actor is the creator, the owner.
   *
   * @param {Organization} organization - The new organization.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async organizationCreated(organization: Organization): Promise<void> {
    const state: OrganizationState = organization.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'organization.created.v1', {
      organizationId: state.id,
      actor: { type: 'user', id: state.ownerUserId },
      version: state.version,
      name: state.name,
      slug: state.slug,
      defaultLanguage: state.defaultLanguage,
      plan: state.plan,
      ownerUserId: state.ownerUserId,
      teamSize: state.teamSize,
      primaryUse: state.primaryUse,
    });
    this.onAppend();
  }

  /**
   * Method organizationUpdated
   *
   * @description
   * Appends `organization.updated.v1` with the whole profile after the change.
   *
   * @param {Organization} organization - The organization after the change.
   * @param {readonly OrganizationField[]} changed - The members that moved.
   * @param {string} actorUserId - The owner or the admin who changed it.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async organizationUpdated(
    organization: Organization,
    changed: readonly OrganizationField[],
    actorUserId: string,
  ): Promise<void> {
    const state: OrganizationState = organization.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'organization.updated.v1', {
      organizationId: state.id,
      actor: { type: 'user', id: actorUserId },
      version: state.version,
      name: state.name,
      slug: state.slug,
      description: state.description,
      website: state.website,
      defaultLanguage: state.defaultLanguage,
      changed: [...changed],
    });
    this.onAppend();
  }

  /**
   * Method memberJoined
   *
   * @description
   * Appends `member.joined.v1`; its actor is the account that joined, and a join by link names the
   * link in `invitationLinkId`.
   *
   * @param {Member} member - The new membership.
   * @param {string | undefined} invitationLinkId - The link used to join, for a join by link.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async memberJoined(member: Member, invitationLinkId?: string): Promise<void> {
    const state: MemberState = member.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'member.joined.v1', {
      organizationId: state.organizationId,
      actor: { type: 'user', id: state.userId },
      version: state.version,
      memberId: state.id,
      userId: state.userId,
      role: state.role,
      invitationId: state.invitationId,
      ...(invitationLinkId === undefined ? {} : { invitationLinkId }),
    });
    this.onAppend();
  }

  /**
   * Method ownershipTransferRequested
   *
   * @description
   * Appends `organization.ownership-transfer-requested.v1`, version 1; its actor is the owner.
   *
   * @param {OwnershipTransfer} transfer - The new pending transfer.
   * @param {TransferRequestFacts} facts - The names and the role the event carries.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async ownershipTransferRequested(
    transfer: OwnershipTransfer,
    facts: TransferRequestFacts,
  ): Promise<void> {
    const state: OwnershipTransferState = transfer.snapshot;
    await this.outbox.append(
      this.transaction,
      eventSchemas,
      'organization.ownership-transfer-requested.v1',
      {
        organizationId: state.organizationId,
        actor: { type: 'user', id: state.fromUserId },
        version: 1,
        transferId: state.id,
        requester: {
          userId: state.fromUserId,
          memberId: state.fromMemberId,
          name: facts.requesterName,
        },
        recipient: {
          userId: state.toUserId,
          memberId: state.toMemberId,
          role: facts.recipientRole,
        },
        organization: { name: facts.organizationName },
        expiresAt: state.expiresAt.toISOString(),
      },
    );
    this.onAppend();
  }

  /**
   * Method ownershipTransferCancelled
   *
   * @description
   * Appends `organization.ownership-transfer-cancelled.v1`, version 2, `reason` `declined` for a
   * declined transfer, else its cancellation.
   *
   * @param {OwnershipTransfer} transfer - The ended transfer.
   * @param {TransferEventActor} actor - Who ended it.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async ownershipTransferCancelled(
    transfer: OwnershipTransfer,
    actor: TransferEventActor,
  ): Promise<void> {
    const state: OwnershipTransferState = transfer.snapshot;
    await this.outbox.append(
      this.transaction,
      eventSchemas,
      'organization.ownership-transfer-cancelled.v1',
      {
        organizationId: state.organizationId,
        actor: { type: actor.type, id: actor.id },
        version: 2,
        transferId: state.id,
        recipientUserId: state.toUserId,
        reason: state.status === 'declined' ? 'declined' : (state.reason ?? 'cancelled'),
      },
    );
    this.onAppend();
  }

  /**
   * Method ownershipTransferred
   *
   * @description
   * Appends `organization.ownership-transferred.v1`; its actor is the new owner.
   *
   * @param {Organization} organization - The organization after the transfer.
   * @param {OwnershipTransfer} transfer - The accepted transfer.
   * @param {Member} newOwner - The new owner's membership after the change.
   * @param {Member} previousOwner - The previous owner's membership after the change.
   * @param {'admin' | 'member'} newOwnerPreviousRole - The role of the new owner before it.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async ownershipTransferred(
    organization: Organization,
    transfer: OwnershipTransfer,
    newOwner: Member,
    previousOwner: Member,
    newOwnerPreviousRole: 'admin' | 'member',
  ): Promise<void> {
    await this.outbox.append(
      this.transaction,
      eventSchemas,
      'organization.ownership-transferred.v1',
      {
        organizationId: organization.id,
        actor: { type: 'user', id: newOwner.userId },
        version: organization.snapshot.version,
        transferId: transfer.id,
        newOwner: {
          memberId: newOwner.id,
          userId: newOwner.userId,
          role: 'owner',
          previousRole: newOwnerPreviousRole,
          membershipVersion: newOwner.snapshot.version,
        },
        previousOwner: {
          memberId: previousOwner.id,
          userId: previousOwner.userId,
          role: 'admin',
          previousRole: 'owner',
          membershipVersion: previousOwner.snapshot.version,
        },
      },
    );
    this.onAppend();
  }

  /**
   * Method memberRoleChanged
   *
   * @description
   * Appends `member.role-changed.v1`.
   *
   * @param {Member} member - The membership after the change.
   * @param {Role} previousRole - The role it had.
   * @param {string} actorUserId - The owner or the admin who changed it.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async memberRoleChanged(
    member: Member,
    previousRole: Role,
    actorUserId: string,
  ): Promise<void> {
    const state: MemberState = member.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'member.role-changed.v1', {
      organizationId: state.organizationId,
      actor: { type: 'user', id: actorUserId },
      version: state.version,
      memberId: state.id,
      userId: state.userId,
      role: state.role,
      previousRole,
    });
    this.onAppend();
  }

  /**
   * Method memberRemoved
   *
   * @description
   * Appends `member.removed.v1` with the role the member had.
   *
   * @param {Member} member - The removed membership.
   * @param {string} actorUserId - The owner or the admin who removed it.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async memberRemoved(member: Member, actorUserId: string): Promise<void> {
    const state: MemberState = member.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'member.removed.v1', {
      organizationId: state.organizationId,
      actor: { type: 'user', id: actorUserId },
      version: state.version,
      memberId: state.id,
      userId: state.userId,
      role: state.role,
    });
    this.onAppend();
  }

  /**
   * Method memberRemovedBySystem
   *
   * @description
   * Appends `member.removed.v1` for a membership of an account identity-service deleted, with the
   * system as its actor; appended in the system transaction of the removal, which the outbox
   * accepts for an event of any organization.
   *
   * @param {Member} member - The removed membership.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async memberRemovedBySystem(member: Member): Promise<void> {
    const state: MemberState = member.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'member.removed.v1', {
      organizationId: state.organizationId,
      actor: SYSTEM_ACTOR,
      version: state.version,
      memberId: state.id,
      userId: state.userId,
      role: state.role,
    });
    this.onAppend();
  }

  /**
   * Method invitationIssued
   *
   * @description
   * Appends `invitation.issued.v1`, one email to send; its actor is the sender, also `inviter`.
   *
   * @param {Invitation} invitation - The invitation as sent.
   * @param {InvitationMail} mail - The sender, the organization and the language of the email.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async invitationIssued(invitation: Invitation, mail: InvitationMail): Promise<void> {
    const state: InvitationState = invitation.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'invitation.issued.v1', {
      organizationId: state.organizationId,
      actor: { type: 'user', id: mail.inviterUserId },
      version: state.version,
      invitationId: state.id,
      email: state.email,
      role: state.role,
      inviter: { userId: mail.inviterUserId, name: mail.inviterName },
      organization: { name: mail.organizationName, memberCount: mail.memberCount },
      expiresAt: state.expiresAt.toISOString(),
      language: mail.language,
    });
    this.onAppend();
  }

  /**
   * Method organizationDeletionScheduled
   *
   * @description
   * Appends `organization.deletion-scheduled.v1`; its actor is the owner.
   *
   * @param {Organization} organization - The organization after the scheduling.
   * @param {OrganizationDeletion} deletion - The pending deletion.
   * @param {string} actorUserId - The owner.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async organizationDeletionScheduled(
    organization: Organization,
    deletion: OrganizationDeletion,
    actorUserId: string,
  ): Promise<void> {
    const state: OrganizationState = organization.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'organization.deletion-scheduled.v1', {
      organizationId: state.id,
      actor: { type: 'user', id: actorUserId },
      version: state.version,
      deletionId: deletion.id,
      deletionSequence: state.deletionSequence,
      deleteAt: deletion.snapshot.deleteAt.toISOString(),
      organization: { name: state.name },
    });
    this.onAppend();
  }

  /**
   * Method organizationDeletionCancelled
   *
   * @description
   * Appends `organization.deletion-cancelled.v1`; its actor is the owner.
   *
   * @param {Organization} organization - The organization after the cancellation.
   * @param {OrganizationDeletion} deletion - The cancelled deletion.
   * @param {string} actorUserId - The owner.
   * @returns {Promise<void>} Resolves once appended.
   */
  public async organizationDeletionCancelled(
    organization: Organization,
    deletion: OrganizationDeletion,
    actorUserId: string,
  ): Promise<void> {
    const state: OrganizationState = organization.snapshot;
    await this.outbox.append(this.transaction, eventSchemas, 'organization.deletion-cancelled.v1', {
      organizationId: state.id,
      actor: { type: 'user', id: actorUserId },
      version: state.version,
      deletionId: deletion.id,
      deletionSequence: state.deletionSequence,
    });
    this.onAppend();
  }

  /**
   * Method organizationDeleted
   *
   * @description
   * Appends `organization.deleted.v1` with the system actor, in the system transaction of the
   * final deletion, which the outbox accepts for an event of any organization.
   *
   * @param {Organization} organization - The organization after its final deletion.
   * @param {OrganizationDeletion} deletion - The deletion carried out.
   * @returns {Promise<Date>} The `occurredAt` the outbox assigned.
   */
  public async organizationDeleted(
    organization: Organization,
    deletion: OrganizationDeletion,
  ): Promise<Date> {
    const state: OrganizationState = organization.snapshot;
    const appended = await this.outbox.append(
      this.transaction,
      eventSchemas,
      'organization.deleted.v1',
      {
        organizationId: state.id,
        actor: SYSTEM_ACTOR,
        version: state.version,
        deletionId: deletion.id,
        deletionSequence: state.deletionSequence,
        ownerUserId: state.ownerUserId,
        organization: { name: state.name },
      },
    );
    this.onAppend();
    return new Date(appended.occurredAt);
  }
  // #endregion
}
