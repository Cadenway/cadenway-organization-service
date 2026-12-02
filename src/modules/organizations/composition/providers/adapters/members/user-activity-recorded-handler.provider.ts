import { CONFIG } from '@cadenway/nest-common';
import { EventConsumers } from '@cadenway/nest-messaging';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { RecordMemberActivity } from '../../../../application/use-cases/commands/members/record-member-activity/record-member-activity.use-case.js';
import { UserActivityRecordedHandler } from '../../../../presentation/messaging/handlers/users/user-activity-recorded.handler.js';

/** Wires the member activity consumer with its rollout switch. */
export const userActivityRecordedHandlerProvider: FactoryProvider<UserActivityRecordedHandler> = {
  provide: UserActivityRecordedHandler,
  inject: [EventConsumers, RecordMemberActivity, CONFIG],
  useFactory: (
    consumers: EventConsumers,
    recordMemberActivity: RecordMemberActivity,
    config: AppConfig,
  ): UserActivityRecordedHandler =>
    new UserActivityRecordedHandler(
      consumers,
      recordMemberActivity,
      config.ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED,
    ),
};
