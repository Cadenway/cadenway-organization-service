import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { FactoryProvider } from '@nestjs/common';

import { DELETE_DUE_ORGANIZATIONS_QUEUE } from '../../../../../../config/job-queues.js';
import { CompleteDueOrganizationDeletions } from '../../../../application/use-cases/commands/organization-deletions/complete-due-organization-deletions/complete-due-organization-deletions.use-case.js';
import { EraseDeletedOrganizations } from '../../../../application/use-cases/commands/organization-deletions/erase-deleted-organizations/erase-deleted-organizations.use-case.js';
import { DeleteDueOrganizationsHandler } from '../../../../presentation/jobs/handlers/organization-deletions/delete-due-organizations.handler.js';

/** Wires the final deletions and the erasures to their own system queue. */
export const deleteDueOrganizationsHandlerProvider: FactoryProvider<DeleteDueOrganizationsHandler> =
  {
    provide: DeleteDueOrganizationsHandler,
    inject: [
      JobWorkerRegistry,
      JobScheduler,
      CompleteDueOrganizationDeletions,
      EraseDeletedOrganizations,
    ],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      complete: CompleteDueOrganizationDeletions,
      erase: EraseDeletedOrganizations,
    ): DeleteDueOrganizationsHandler =>
      new DeleteDueOrganizationsHandler(
        workers,
        scheduler,
        complete,
        erase,
        DELETE_DUE_ORGANIZATIONS_QUEUE,
      ),
  };
