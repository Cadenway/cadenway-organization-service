import type { FactoryProvider } from '@nestjs/common';

import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { RecordMemberActivity } from '../../../../application/use-cases/commands/members/record-member-activity/record-member-activity.use-case.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/** Builds the projection of `user.activity-recorded.v1` onto the memberships. */
export const recordMemberActivityProvider: FactoryProvider<RecordMemberActivity> = {
  provide: RecordMemberActivity,
  inject: [UNIT_OF_WORK],
  useFactory: (unitOfWork: OrganizationsUnitOfWork): RecordMemberActivity =>
    new RecordMemberActivity(unitOfWork),
};
