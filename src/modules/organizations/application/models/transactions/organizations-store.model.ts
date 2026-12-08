import type { OrganizationEvents } from '../../ports/outbound/messaging/organizations/organization-events.port.js';
import type { AuditLogRepository } from '../../ports/outbound/persistence/audit/audit-log-repository.port.js';
import type { AuditRecorder } from '../../ports/outbound/persistence/audit/audit-recorder.port.js';
import type { SeatEntitlementRepository } from '../../ports/outbound/persistence/billing/seat-entitlement-repository.port.js';
import type { DirectoryRepository } from '../../ports/outbound/persistence/directory/directory-repository.port.js';
import type { InvitationBatchReplayRepository } from '../../ports/outbound/persistence/invitations/invitation-batch-replay-repository.port.js';
import type { InvitationEmailRepository } from '../../ports/outbound/persistence/invitations/invitation-email-repository.port.js';
import type { InvitationLinkRepository } from '../../ports/outbound/persistence/invitation-links/invitation-link-repository.port.js';
import type { InvitationRepository } from '../../ports/outbound/persistence/invitations/invitation-repository.port.js';
import type { OwnershipTransferRepository } from '../../ports/outbound/persistence/ownership-transfers/ownership-transfer-repository.port.js';
import type { RequestReplayRepository } from '../../ports/outbound/persistence/replays/request-replay-repository.port.js';
import type { MemberRepository } from '../../ports/outbound/persistence/members/member-repository.port.js';
import type { OrganizationCreationReplayRepository } from '../../ports/outbound/persistence/organizations/organization-creation-replay-repository.port.js';
import type { OrganizationRepository } from '../../ports/outbound/persistence/organizations/organization-repository.port.js';
import type { DeletedOrganizationRepository } from '../../ports/outbound/persistence/organization-deletions/deleted-organization-repository.port.js';
import type { OrganizationDeletionRepository } from '../../ports/outbound/persistence/organization-deletions/organization-deletion-repository.port.js';

/**
 * Interface OrganizationsStore
 *
 * @description
 * The repositories and the outbox of one transaction of the organizations module.
 */
export interface OrganizationsStore {
  // #region Properties
  /**
   * Property organizations
   *
   * @description
   * The organizations.
   *
   * @type {OrganizationRepository}
   * @readonly
   */
  readonly organizations: OrganizationRepository;

  /**
   * Property members
   *
   * @description
   * The memberships.
   *
   * @type {MemberRepository}
   * @readonly
   */
  readonly members: MemberRepository;

  /** The Billing seat projection of the tenant. */
  readonly seatEntitlements: SeatEntitlementRepository;

  /**
   * Property invitations
   *
   * @description
   * The invitations.
   *
   * @type {InvitationRepository}
   * @readonly
   */
  readonly invitations: InvitationRepository;

  /**
   * Property invitationEmails
   *
   * @description
   * The ledger of the invitation emails, for the daily allowance.
   *
   * @type {InvitationEmailRepository}
   * @readonly
   */
  readonly invitationEmails: InvitationEmailRepository;

  /**
   * Property invitationBatchReplays
   *
   * @description
   * The replay records of the invitation batches sent with an `Idempotency-Key`.
   *
   * @type {InvitationBatchReplayRepository}
   * @readonly
   */
  readonly invitationBatchReplays: InvitationBatchReplayRepository;

  /**
   * Property directory
   *
   * @description
   * The user directory, projected from the events of identity-service.
   *
   * @type {DirectoryRepository}
   * @readonly
   */
  readonly directory: DirectoryRepository;

  /** The invitation link slot of each organization and the link in it. */
  readonly invitationLinks: InvitationLinkRepository;

  /** The transfers of ownership. */
  readonly ownershipTransfers: OwnershipTransferRepository;

  /** The scheduled deletions of the organizations. */
  readonly organizationDeletions: OrganizationDeletionRepository;

  /** The tombstones of the organizations deleted for good and their erasure work. */
  readonly deletedOrganizations: DeletedOrganizationRepository;

  /** The replay records of the keyed writes of the invitation link and of the transfers. */
  readonly requestReplays: RequestReplayRepository;

  /** The reservations and replay records of the keyed creations of organizations. */
  readonly organizationCreationReplays: OrganizationCreationReplayRepository;

  /** The recorder of the audit log, in the transaction of the action it records. */
  readonly audit: AuditRecorder;

  /** The audit log of the organizations, to read it and to forget a deleted account. */
  readonly auditLog: AuditLogRepository;

  /**
   * Property events
   *
   * @description
   * The outbox of the transaction.
   *
   * @type {OrganizationEvents}
   * @readonly
   */
  readonly events: OrganizationEvents;
  // #endregion
}
