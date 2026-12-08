import { DATABASE_POOL } from '@cadenway/nest-common/database';
import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { FactoryProvider } from '@nestjs/common';

import { PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE } from '../../../../../../config/job-queues.js';
import { OrganizationCreationReplayPurgeCutShortError } from '../../../../application/models/organizations/organization-creation-replay-purge-cut-short.model.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { CreateOrganizationKeyed } from '../../../../application/use-cases/commands/organizations/create-organization-keyed/create-organization-keyed.use-case.js';
import { PurgeOrganizationCreationReplays } from '../../../../application/use-cases/commands/organizations/purge-organization-creation-replays/purge-organization-creation-replays.use-case.js';
import { DiscardableExpiredOrganizationCreationReplays } from '../../../../infrastructure/persistence/drizzle/repositories/organizations/expired-organization-creation-replays.repository.js';
import { DiscardableSystemTransactions } from '../../../../infrastructure/persistence/drizzle/transactions/invitations/discardable-system.transaction.js';
import { PurgeOrganizationCreationReplaysHandler } from '../../../../presentation/jobs/handlers/organizations/purge-organization-creation-replays.handler.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/**
 * Constant createOrganizationKeyedProviders
 *
 * @description
 * The keyed creation of an organization, with its system transactions, clock and the replay
 * record budget of its policy, and the recurring purge of its expired records, on system
 * transactions of the service's pool whose connection it can discard at its deadline or abort.
 *
 * @type {readonly FactoryProvider[]}
 */
export const createOrganizationKeyedProviders: readonly FactoryProvider[] = [
  {
    provide: CreateOrganizationKeyed,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): CreateOrganizationKeyed =>
      new CreateOrganizationKeyed(unitOfWork, clock),
  },
  {
    provide: PurgeOrganizationCreationReplays,
    inject: [DATABASE_POOL],
    useFactory: (
      pool: ConstructorParameters<typeof DiscardableSystemTransactions>[0],
    ): PurgeOrganizationCreationReplays =>
      new PurgeOrganizationCreationReplays(
        new DiscardableExpiredOrganizationCreationReplays(
          new DiscardableSystemTransactions(pool),
          (trigger, cause) => new OrganizationCreationReplayPurgeCutShortError(trigger, cause),
        ),
      ),
  },
  {
    provide: PurgeOrganizationCreationReplaysHandler,
    inject: [JobWorkerRegistry, JobScheduler, PurgeOrganizationCreationReplays],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      purge: PurgeOrganizationCreationReplays,
    ): PurgeOrganizationCreationReplaysHandler =>
      new PurgeOrganizationCreationReplaysHandler(
        workers,
        scheduler,
        purge,
        PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE,
      ),
  },
];
