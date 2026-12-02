import type { Invitation } from '../../../../../domain/aggregates/invitation/invitation.aggregate.js';
import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { Role } from '../../../../../domain/value-objects/members/role.value-object.js';
import type { OrganizationField } from '../../../../../domain/value-objects/organizations/organization-field.value-object.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { InvitationMail } from '../../../../models/invitations/invitation-mail.model.js';
import type { TransferEventActor } from '../../../../models/ownership-transfers/transfer-event-actor.model.js';
import type { TransferRequestFacts } from '../../../../models/ownership-transfers/transfer-request-facts.model.js';

/**
 * Interface OrganizationEvents
 *
 * @description
 * The events of `asyncapi/organization-service.yaml`, appended to the outbox in the transaction of
 * the change, each with the organization it belongs to and the version of its aggregate after the
 * change.
 */
export interface OrganizationEvents {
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
  organizationCreated(organization: Organization): Promise<void>;

  /**
   * Method organizationUpdated
   *
   * @description
   * Appends `organization.updated.v1` with the whole profile and the members that moved.
   *
   * @param {Organization} organization - The organization after the change.
   * @param {readonly OrganizationField[]} changed - The members that moved, one at least.
   * @param {string} actorUserId - The owner or the admin who changed it.
   * @returns {Promise<void>} Resolves once appended.
   */
  organizationUpdated(
    organization: Organization,
    changed: readonly OrganizationField[],
    actorUserId: string,
  ): Promise<void>;

  /**
   * Method memberJoined
   *
   * @description
   * Appends `member.joined.v1`; its actor is the account that joined. A join with the invitation
   * link carries `invitationLinkId`, never the token.
   *
   * @param {Member} member - The new membership.
   * @param {string | undefined} invitationLinkId - The link used to join, for a join by link.
   * @returns {Promise<void>} Resolves once appended.
   */
  memberJoined(member: Member, invitationLinkId?: string): Promise<void>;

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
  ownershipTransferRequested(
    transfer: OwnershipTransfer,
    facts: TransferRequestFacts,
  ): Promise<void>;

  /**
   * Method ownershipTransferCancelled
   *
   * @description
   * Appends `organization.ownership-transfer-cancelled.v1`, version 2, with its `reason`:
   * `declined` for a declined transfer, else the reason of its cancellation.
   *
   * @param {OwnershipTransfer} transfer - The transfer after its end.
   * @param {TransferEventActor} actor - Who ended it.
   * @returns {Promise<void>} Resolves once appended.
   */
  ownershipTransferCancelled(transfer: OwnershipTransfer, actor: TransferEventActor): Promise<void>;

  /**
   * Method ownershipTransferred
   *
   * @description
   * Appends `organization.ownership-transferred.v1`, the only event of the two role changes of an
   * accepted transfer, each with its membership version; `version` is the organization's.
   *
   * @param {Organization} organization - The organization after the transfer.
   * @param {OwnershipTransfer} transfer - The accepted transfer.
   * @param {Member} newOwner - The membership of the new owner, after the change.
   * @param {Member} previousOwner - The membership of the previous owner, after the change.
   * @param {'admin' | 'member'} newOwnerPreviousRole - The role of the new owner before it.
   * @returns {Promise<void>} Resolves once appended.
   */
  ownershipTransferred(
    organization: Organization,
    transfer: OwnershipTransfer,
    newOwner: Member,
    previousOwner: Member,
    newOwnerPreviousRole: 'admin' | 'member',
  ): Promise<void>;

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
  memberRoleChanged(member: Member, previousRole: Role, actorUserId: string): Promise<void>;

  /**
   * Method memberRemoved
   *
   * @description
   * Appends `member.removed.v1`, the last event of the membership.
   *
   * @param {Member} member - The removed membership.
   * @param {string} actorUserId - The owner or the admin who removed it.
   * @returns {Promise<void>} Resolves once appended.
   */
  memberRemoved(member: Member, actorUserId: string): Promise<void>;

  /**
   * Method memberRemovedBySystem
   *
   * @description
   * Appends `member.removed.v1` for a membership of an account identity-service deleted
   * (`user.deleted.v1`), the last event of the membership; its actor is the system,
   * `{ type: 'system', id: 'organization-service' }`, as the contract says.
   *
   * @param {Member} member - The removed membership.
   * @returns {Promise<void>} Resolves once appended.
   */
  memberRemovedBySystem(member: Member): Promise<void>;

  /**
   * Method invitationIssued
   *
   * @description
   * Appends `invitation.issued.v1`, one email to send, at the creation and at each resend of an
   * invitation; its actor is the sender, also its `inviter`.
   *
   * @param {Invitation} invitation - The invitation as sent.
   * @param {InvitationMail} mail - The sender, the organization and the language of the email.
   * @returns {Promise<void>} Resolves once appended.
   */
  invitationIssued(invitation: Invitation, mail: InvitationMail): Promise<void>;

  /**
   * Method organizationDeletionScheduled
   *
   * @description
   * Appends `organization.deletion-scheduled.v1`; its actor is the owner who scheduled it, and it
   * carries the name of the organization for the emails of the deletion.
   *
   * @param {Organization} organization - The organization after the scheduling.
   * @param {OrganizationDeletion} deletion - The pending deletion.
   * @param {string} actorUserId - The owner.
   * @returns {Promise<void>} Resolves once appended.
   */
  organizationDeletionScheduled(
    organization: Organization,
    deletion: OrganizationDeletion,
    actorUserId: string,
  ): Promise<void>;

  /**
   * Method organizationDeletionCancelled
   *
   * @description
   * Appends `organization.deletion-cancelled.v1`; its actor is the owner who cancelled it.
   *
   * @param {Organization} organization - The organization after the cancellation.
   * @param {OrganizationDeletion} deletion - The cancelled deletion.
   * @param {string} actorUserId - The owner.
   * @returns {Promise<void>} Resolves once appended.
   */
  organizationDeletionCancelled(
    organization: Organization,
    deletion: OrganizationDeletion,
    actorUserId: string,
  ): Promise<void>;

  /**
   * Method organizationDeleted
   *
   * @description
   * Appends `organization.deleted.v1`, the last event of the organization, with the system actor
   * `{ type: 'system', id: 'organization-service' }`, its owner and its name, in a system
   * transaction.
   *
   * @param {Organization} organization - The organization after its final deletion.
   * @param {OrganizationDeletion} deletion - The deletion carried out.
   * @returns {Promise<Date>} The `occurredAt` of the event, the `deletedAt` of the tombstone.
   */
  organizationDeleted(organization: Organization, deletion: OrganizationDeletion): Promise<Date>;
  // #endregion
}
