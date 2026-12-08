import { Module } from '@nestjs/common';

import {
  billingAuditFactsHandlerProvider,
  forgetDeletedAccountsHandlerProvider,
  purgeExpiredAuditEntriesHandlerProvider,
} from './composition/providers/adapters/audit/audit-log-handlers.provider.js';
import { subscriptionChangedHandlerProvider } from './composition/providers/adapters/billing/subscription-changed-handler.provider.js';
import { clearRemovedMemberActivityHandlerProvider } from './composition/providers/adapters/members/clear-removed-member-activity-handler.provider.js';
import { userActivityRecordedHandlerProvider } from './composition/providers/adapters/members/user-activity-recorded-handler.provider.js';
import { purgeInvitationBatchReplaysHandlerProvider } from './composition/providers/adapters/invitations/purge-invitation-batch-replays-handler.provider.js';
import { expireOrganizationLogoUploadsHandlerProvider } from './composition/providers/adapters/logo/expire-organization-logo-uploads-handler.provider.js';
import { clockProvider } from './composition/providers/adapters/organizations/clock.provider.js';
import { verifiedEmailAuthorityProvider } from './composition/providers/adapters/invitations/verified-email-authority.provider.js';
import { unitOfWorkProvider } from './composition/providers/adapters/organizations/unit-of-work.provider.js';
import { auditLogProviders } from './composition/providers/use-cases/audit/audit-log.provider.js';
import { applySeatEntitlementProvider } from './composition/providers/use-cases/billing/apply-seat-entitlement.provider.js';
import { billingAuthorityProviders } from './composition/providers/use-cases/billing/billing-authority.provider.js';
import { checkAutomationRecipientProvider } from './composition/providers/use-cases/automation/check-automation-recipient.provider.js';
import { projectEmailChangeProvider } from './composition/providers/use-cases/directory/project-email-change.provider.js';
import { projectEmailVerificationProvider } from './composition/providers/use-cases/directory/project-email-verification.provider.js';
import { projectProfileUpdateProvider } from './composition/providers/use-cases/directory/project-profile-update.provider.js';
import { projectTwoStepVerificationChangeProvider } from './composition/providers/use-cases/directory/project-two-step-verification-change.provider.js';
import { projectUserSignUpProvider } from './composition/providers/use-cases/directory/project-user-sign-up.provider.js';
import { acceptInvitationProvider } from './composition/providers/use-cases/invitations/accept-invitation.provider.js';
import { inviteMembersProvider } from './composition/providers/use-cases/invitations/invite-members.provider.js';
import { getInvitationProvider } from './composition/providers/use-cases/invitations/get-invitation.provider.js';
import { listInvitationsProvider } from './composition/providers/use-cases/invitations/list-invitations.provider.js';
import { listReceivedInvitationsProvider } from './composition/providers/use-cases/invitations/list-received-invitations.provider.js';
import { refuseInvitationProvider } from './composition/providers/use-cases/invitations/refuse-invitation.provider.js';
import { resendInvitationProvider } from './composition/providers/use-cases/invitations/resend-invitation.provider.js';
import { revokeInvitationProvider } from './composition/providers/use-cases/invitations/revoke-invitation.provider.js';
import { organizationLogoProviders } from './composition/providers/use-cases/logo/organization-logo.provider.js';
import { changeMemberRoleProvider } from './composition/providers/use-cases/members/change-member-role.provider.js';
import { getMemberProvider } from './composition/providers/use-cases/members/get-member.provider.js';
import { listAccountMembershipsProvider } from './composition/providers/use-cases/members/list-account-memberships.provider.js';
import { listMembersProvider } from './composition/providers/use-cases/members/list-members.provider.js';
import { lookupMemberNamesProvider } from './composition/providers/use-cases/members/lookup-member-names.provider.js';
import { removeDeletedUserProvider } from './composition/providers/use-cases/members/remove-deleted-user.provider.js';
import { recordMemberActivityProvider } from './composition/providers/use-cases/members/record-member-activity.provider.js';
import { removeMemberProvider } from './composition/providers/use-cases/members/remove-member.provider.js';
import { reserveAccountDeletionProvider } from './composition/providers/use-cases/members/reserve-account-deletion.provider.js';
import { createOrganizationProvider } from './composition/providers/use-cases/organizations/create-organization.provider.js';
import { createOrganizationKeyedProviders } from './composition/providers/use-cases/organizations/create-organization-keyed.provider.js';
import { getCurrentOrganizationProvider } from './composition/providers/use-cases/organizations/get-current-organization.provider.js';
import { listMyOrganizationsProvider } from './composition/providers/use-cases/organizations/list-my-organizations.provider.js';
import { updateOrganizationProvider } from './composition/providers/use-cases/organizations/update-organization.provider.js';
import { getSearchMembershipProvider } from './composition/providers/use-cases/search/get-search-membership.provider.js';
import { listSearchOrganizationsProvider } from './composition/providers/use-cases/search/list-search-organizations.provider.js';
import { searchOrganizationCursorProvider } from './composition/providers/use-cases/search/search-organization-cursor.provider.js';
import { invitationLinkProviders } from './composition/providers/use-cases/invitation-links/invitation-link.provider.js';
import { AuditLogController } from './presentation/http/controllers/audit/audit-log.controller.js';
import {
  InvitationLinkAcceptanceController,
  InvitationLinkInspectionController,
} from './presentation/http/controllers/invitation-links/invitation-link-joins.controller.js';
import { InvitationLinkController } from './presentation/http/controllers/invitation-links/invitation-link.controller.js';
import { deleteDueOrganizationsHandlerProvider } from './composition/providers/adapters/organization-deletions/delete-due-organizations-handler.provider.js';
import { organizationDeletionProviders } from './composition/providers/use-cases/organization-deletions/organization-deletion.provider.js';
import { OrganizationDeletionStatesController } from './presentation/http/controllers/organization-deletions/organization-deletion-states.controller.js';
import { DeletedOrganizationsController } from './presentation/http/controllers/organization-deletions/deleted-organizations.controller.js';
import { OrganizationDeletionController } from './presentation/http/controllers/organization-deletions/organization-deletion.controller.js';
import { OwnedOrganizationDeletionsController } from './presentation/http/controllers/organization-deletions/owned-organization-deletions.controller.js';
import { ownershipTransferProviders } from './composition/providers/use-cases/ownership-transfers/ownership-transfer.provider.js';
import { OwnershipTransferController } from './presentation/http/controllers/ownership-transfers/ownership-transfer.controller.js';
import { ReceivedOwnershipTransfersController } from './presentation/http/controllers/ownership-transfers/received-ownership-transfers.controller.js';
import { BillingAuthorityController } from './presentation/http/controllers/billing/billing-authority.controller.js';
import { AutomationRecipientController } from './presentation/http/controllers/automation/automation-recipient.controller.js';
import { QuotaNotificationRecipientsController } from './presentation/http/controllers/billing/quota-notification-recipients.controller.js';
import { InvitationBatchesController } from './presentation/http/controllers/invitations/invitation-batches.controller.js';
import { InvitationsController } from './presentation/http/controllers/invitations/invitations.controller.js';
import { ReceivedInvitationsController } from './presentation/http/controllers/invitations/received-invitations.controller.js';
import { OrganizationLogoController } from './presentation/http/controllers/logo/organization-logo.controller.js';
import { MembersController } from './presentation/http/controllers/members/members.controller.js';
import { AccountMembershipsController } from './presentation/http/controllers/members/account-memberships.controller.js';
import { AccountDeletionReservationsController } from './presentation/http/controllers/members/account-deletion-reservations.controller.js';
import { MemberNamesController } from './presentation/http/controllers/members/member-names.controller.js';
import { OrganizationCreationsController } from './presentation/http/controllers/organizations/organization-creations.controller.js';
import { OrganizationsController } from './presentation/http/controllers/organizations/organizations.controller.js';
import { SearchAuthorityController } from './presentation/http/controllers/search/search-authority.controller.js';
import { UserDeletedHandler } from './presentation/messaging/handlers/users/user-deleted.handler.js';
import { UserEmailChangedHandler } from './presentation/messaging/handlers/users/user-email-changed.handler.js';
import { UserEmailVerifiedHandler } from './presentation/messaging/handlers/users/user-email-verified.handler.js';
import { UserProfileUpdatedHandler } from './presentation/messaging/handlers/users/user-profile-updated.handler.js';
import { UserSignedUpHandler } from './presentation/messaging/handlers/users/user-signed-up.handler.js';
import { UserTwoStepVerificationChangedHandler } from './presentation/messaging/handlers/users/user-two-step-verification-changed.handler.js';

/**
 * Class OrganizationsModule
 *
 * @description
 * Composition root of the organizations module: organizations, their members, the invitations to
 * join them, the audit log of each organization, and the user directory projected from the events
 * of identity-service (see its
 * `MODULE.md`). Use cases are plain classes built by the registered factories from their ports;
 * the transactions are the runners and the outbox of the kit, provided globally by `AppModule`.
 */
@Module({
  controllers: [
    OrganizationsController,
    OrganizationCreationsController,
    OrganizationLogoController,
    MembersController,
    AccountDeletionReservationsController,
    AccountMembershipsController,
    MemberNamesController,
    InvitationsController,
    InvitationBatchesController,
    ReceivedInvitationsController,
    SearchAuthorityController,
    AutomationRecipientController,
    BillingAuthorityController,
    QuotaNotificationRecipientsController,
    AuditLogController,
    InvitationLinkController,
    InvitationLinkInspectionController,
    InvitationLinkAcceptanceController,
    OwnershipTransferController,
    ReceivedOwnershipTransfersController,
    OrganizationDeletionController,
    OwnedOrganizationDeletionsController,
    DeletedOrganizationsController,
    OrganizationDeletionStatesController,
  ],
  providers: [
    unitOfWorkProvider,
    clockProvider,
    ...invitationLinkProviders,
    ...ownershipTransferProviders,
    ...organizationDeletionProviders,
    deleteDueOrganizationsHandlerProvider,
    ...organizationLogoProviders,
    ...billingAuthorityProviders,
    applySeatEntitlementProvider,
    checkAutomationRecipientProvider,
    expireOrganizationLogoUploadsHandlerProvider,
    purgeInvitationBatchReplaysHandlerProvider,
    createOrganizationProvider,
    ...createOrganizationKeyedProviders,
    updateOrganizationProvider,
    getCurrentOrganizationProvider,
    listMyOrganizationsProvider,
    getSearchMembershipProvider,
    listSearchOrganizationsProvider,
    searchOrganizationCursorProvider,
    listMembersProvider,
    lookupMemberNamesProvider,
    getMemberProvider,
    listAccountMembershipsProvider,
    changeMemberRoleProvider,
    removeMemberProvider,
    inviteMembersProvider,
    getInvitationProvider,
    listInvitationsProvider,
    resendInvitationProvider,
    revokeInvitationProvider,
    listReceivedInvitationsProvider,
    verifiedEmailAuthorityProvider,
    acceptInvitationProvider,
    refuseInvitationProvider,
    projectUserSignUpProvider,
    projectEmailVerificationProvider,
    projectProfileUpdateProvider,
    projectEmailChangeProvider,
    projectTwoStepVerificationChangeProvider,
    removeDeletedUserProvider,
    reserveAccountDeletionProvider,
    subscriptionChangedHandlerProvider,
    recordMemberActivityProvider,
    userActivityRecordedHandlerProvider,
    clearRemovedMemberActivityHandlerProvider,
    ...auditLogProviders,
    billingAuditFactsHandlerProvider,
    purgeExpiredAuditEntriesHandlerProvider,
    forgetDeletedAccountsHandlerProvider,
    UserSignedUpHandler,
    UserEmailVerifiedHandler,
    UserProfileUpdatedHandler,
    UserEmailChangedHandler,
    UserTwoStepVerificationChangedHandler,
    UserDeletedHandler,
  ],
})
export class OrganizationsModule {}
