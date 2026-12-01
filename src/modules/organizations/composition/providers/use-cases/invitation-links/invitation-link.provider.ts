import { CONFIG } from '@cadenway/nest-common';
import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { PURGE_REQUEST_REPLAYS_QUEUE } from '../../../../../../config/job-queues.js';
import type { VerifiedEmailAuthority } from '../../../../application/ports/outbound/identity/invitations/verified-email-authority.port.js';
import type { InvitationLinkSecrets } from '../../../../application/ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { AcceptInvitationLink } from '../../../../application/use-cases/commands/invitation-links/accept-invitation-link/accept-invitation-link.use-case.js';
import { CreateInvitationLink } from '../../../../application/use-cases/commands/invitation-links/create-invitation-link/create-invitation-link.use-case.js';
import { DisableInvitationLink } from '../../../../application/use-cases/commands/invitation-links/disable-invitation-link/disable-invitation-link.use-case.js';
import { RegenerateInvitationLink } from '../../../../application/use-cases/commands/invitation-links/regenerate-invitation-link/regenerate-invitation-link.use-case.js';
import { PurgeRequestReplays } from '../../../../application/use-cases/commands/replays/purge-request-replays/purge-request-replays.use-case.js';
import { CheckInvitationLinksServed } from '../../../../application/use-cases/queries/invitation-links/check-invitation-links-served/check-invitation-links-served.use-case.js';
import { GetInvitationLink } from '../../../../application/use-cases/queries/invitation-links/get-invitation-link/get-invitation-link.use-case.js';
import { InspectInvitationLink } from '../../../../application/use-cases/queries/invitation-links/inspect-invitation-link/inspect-invitation-link.use-case.js';
import { KeyedInvitationLinkSecrets } from '../../../../infrastructure/adapters/security/keyed-invitation-link-secrets.adapter.js';
import { UnconfiguredInvitationLinkSecrets } from '../../../../infrastructure/adapters/security/unconfigured-invitation-link-secrets.adapter.js';
import { PurgeRequestReplaysHandler } from '../../../../presentation/jobs/handlers/replays/purge-request-replays.handler.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { INVITATION_LINK_SECRETS } from '../../../tokens/invitation-links/invitation-link-secrets.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';
import { VERIFIED_EMAIL_AUTHORITY } from '../../adapters/invitations/verified-email-authority.provider.js';

/**
 * Constant invitationLinkProviders
 *
 * @description
 * The tokens of the invitation link, from `INVITATION_LINK_SECRET` (an adapter that refuses every
 * call without it, while the routes are not served), its use cases, and the purge of the replay
 * records of the keyed writes.
 *
 * @type {readonly FactoryProvider[]}
 */
export const invitationLinkProviders: readonly FactoryProvider[] = [
  {
    provide: INVITATION_LINK_SECRETS,
    inject: [CONFIG],
    useFactory: (config: AppConfig): InvitationLinkSecrets =>
      config.INVITATION_LINK_SECRET === undefined
        ? new UnconfiguredInvitationLinkSecrets()
        : new KeyedInvitationLinkSecrets(config.INVITATION_LINK_SECRET),
  },
  {
    provide: CheckInvitationLinksServed,
    inject: [CONFIG],
    useFactory: (config: AppConfig): CheckInvitationLinksServed =>
      new CheckInvitationLinksServed(config.INVITATION_LINK_SECRET !== undefined),
  },
  {
    provide: GetInvitationLink,
    inject: [UNIT_OF_WORK, CLOCK, INVITATION_LINK_SECRETS],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
      secrets: InvitationLinkSecrets,
    ): GetInvitationLink => new GetInvitationLink(unitOfWork, clock, secrets),
  },
  {
    provide: CreateInvitationLink,
    inject: [UNIT_OF_WORK, CLOCK, INVITATION_LINK_SECRETS],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
      secrets: InvitationLinkSecrets,
    ): CreateInvitationLink => new CreateInvitationLink(unitOfWork, clock, secrets),
  },
  {
    provide: RegenerateInvitationLink,
    inject: [UNIT_OF_WORK, CLOCK, INVITATION_LINK_SECRETS],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
      secrets: InvitationLinkSecrets,
    ): RegenerateInvitationLink => new RegenerateInvitationLink(unitOfWork, clock, secrets),
  },
  {
    provide: DisableInvitationLink,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): DisableInvitationLink =>
      new DisableInvitationLink(unitOfWork),
  },
  {
    provide: InspectInvitationLink,
    inject: [UNIT_OF_WORK, CLOCK, INVITATION_LINK_SECRETS],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
      secrets: InvitationLinkSecrets,
    ): InspectInvitationLink => new InspectInvitationLink(unitOfWork, clock, secrets),
  },
  {
    provide: AcceptInvitationLink,
    inject: [UNIT_OF_WORK, CLOCK, INVITATION_LINK_SECRETS, VERIFIED_EMAIL_AUTHORITY, CONFIG],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
      secrets: InvitationLinkSecrets,
      verifiedEmails: VerifiedEmailAuthority,
      config: AppConfig,
    ): AcceptInvitationLink =>
      new AcceptInvitationLink(
        unitOfWork,
        clock,
        secrets,
        verifiedEmails,
        config.ORGANIZATION_SEAT_QUOTA_ENABLED,
      ),
  },
  {
    provide: PurgeRequestReplays,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): PurgeRequestReplays =>
      new PurgeRequestReplays(unitOfWork),
  },
  {
    provide: PurgeRequestReplaysHandler,
    inject: [JobWorkerRegistry, JobScheduler, PurgeRequestReplays],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      purge: PurgeRequestReplays,
    ): PurgeRequestReplaysHandler =>
      new PurgeRequestReplaysHandler(workers, scheduler, purge, PURGE_REQUEST_REPLAYS_QUEUE),
  },
];
