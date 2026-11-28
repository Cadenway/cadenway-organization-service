import { CONFIG } from '@cadenway/nest-common';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { InviteMembers } from '../../../../application/use-cases/commands/invitations/invite-members/invite-members.use-case.js';
import { KEYED_INVITATION_BATCH_BUDGET } from '../../../../domain/policies/invitations/keyed-invitation-batch-budget.policy.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/**
 * Constant inviteMembersProvider
 *
 * @description
 * Builds the invitation batch with its clock and, while `INVITATION_BATCH_BUDGET_ENFORCED` is on,
 * the replay record budget of an organization, `KEYED_INVITATION_BATCH_BUDGET`; off, keyed batches
 * are admitted without a budget.
 *
 * @type {FactoryProvider<InviteMembers>}
 */
export const inviteMembersProvider: FactoryProvider<InviteMembers> = {
  provide: InviteMembers,
  inject: [UNIT_OF_WORK, CLOCK, CONFIG],
  useFactory: (
    unitOfWork: OrganizationsUnitOfWork,
    clock: Clock,
    config: AppConfig,
  ): InviteMembers =>
    new InviteMembers(
      unitOfWork,
      clock,
      config.INVITATION_BATCH_BUDGET_ENFORCED ? KEYED_INVITATION_BATCH_BUDGET : null,
    ),
};
