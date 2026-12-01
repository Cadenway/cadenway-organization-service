import { CONFIG } from '@cadenway/nest-common';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { ChangeMemberRole } from '../../../../application/use-cases/commands/members/change-member-role/change-member-role.use-case.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/**
 * Constant changeMemberRoleProvider
 *
 * @description
 * Builds the change of role of a member.
 *
 * @type {FactoryProvider<ChangeMemberRole>}
 */
export const changeMemberRoleProvider: FactoryProvider<ChangeMemberRole> = {
  provide: ChangeMemberRole,
  inject: [UNIT_OF_WORK, CLOCK, CONFIG],
  useFactory: (
    unitOfWork: OrganizationsUnitOfWork,
    clock: Clock,
    config: AppConfig,
  ): ChangeMemberRole =>
    new ChangeMemberRole(unitOfWork, clock, config.ORGANIZATION_SEAT_QUOTA_ENABLED),
};
