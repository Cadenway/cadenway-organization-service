import {
  USER_ACTIVITY_RECORDED_V1,
  userActivityRecordedV1Schema,
} from '@cadenway/contracts/events/identity-service';
import type { UserActivityRecordedV1 } from '@cadenway/contracts/events/identity-service';
import type { EventConsumers } from '@cadenway/nest-messaging';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { RecordMemberActivity } from '../../../../application/use-cases/commands/members/record-member-activity/record-member-activity.use-case.js';

/** The validator of the one event of the consumer, from the installed contract. */
const schemas = { [USER_ACTIVITY_RECORDED_V1]: userActivityRecordedV1Schema };

/**
 * Constant MEMBER_ACTIVITY_REDELIVERY
 *
 * @description
 * How long the consumer keeps trying an event whose handling fails: 1 s, 5 s, 30 s, 2 min, 10 min
 * then 30 min, 8 deliveries, about 1 h 13 min before the dead letter. Longer than the kit's default
 * (about 2 min 36 s), so a short database outage does not turn every window then in flight into a
 * dead letter; shorter than the directory's day, since the next window of the member, five minutes
 * later, supersedes a lost one.
 *
 * @type {{ readonly delaysMs: readonly number[]; readonly maxDeliveries: number }}
 */
const MEMBER_ACTIVITY_REDELIVERY: {
  readonly delaysMs: readonly number[];
  readonly maxDeliveries: number;
} = {
  delaysMs: [1_000, 5_000, 30_000, 120_000, 600_000, 1_800_000],
  maxDeliveries: 8,
};

/**
 * Class UserActivityRecordedHandler
 *
 * @description
 * Consumes `user.activity-recorded.v1` of identity-service into the last activity of the
 * memberships, through the durable consumer `organization-service__project-member-activity`, from
 * what the stream still holds, while `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED` is on
 * (cadenway-ops grants the consumer first). The kit runs it in the tenant of the event's organization and deduplicates
 * on the event id in the same transaction. Only `memberId`, `userId`, `lastActiveAt` and `version`
 * are read (data minimisation); the actor and `occurredAt` are neither stored nor logged.
 */
export class UserActivityRecordedHandler implements OnApplicationBootstrap {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the consumers, the use case and the rollout switch.
   *
   * @param {EventConsumers} consumers - The event consumers of the kit.
   * @param {RecordMemberActivity} recordMemberActivity - The projection.
   * @param {boolean} enabled - Whether the deployment subscribes the consumer.
   * @constructor
   */
  public constructor(
    private readonly consumers: EventConsumers,
    private readonly recordMemberActivity: RecordMemberActivity,
    private readonly enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method onApplicationBootstrap
   *
   * @description
   * Registers the durable consumer once the application has bootstrapped, when enabled.
   *
   * @returns {Promise<void>} Resolves once subscribed, or at once when disabled.
   */
  public async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;

    await this.consumers.subscribe({
      handler: 'project-member-activity',
      schemas,
      event: USER_ACTIVITY_RECORDED_V1,
      redelivery: MEMBER_ACTIVITY_REDELIVERY,
      handle: async (payload: UserActivityRecordedV1): Promise<void> => {
        await this.recordMemberActivity.execute({
          organizationId: payload.organizationId,
          activity: {
            memberId: payload.memberId,
            userId: payload.userId,
            lastActiveAt: new Date(payload.lastActiveAt),
            version: payload.version,
          },
        });
      },
    });
  }
  // #endregion
}
