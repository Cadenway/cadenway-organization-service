import { CONFIG } from '@cadenway/nest-common';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { CancelOrganizationDeletion } from '../../../../application/use-cases/commands/organization-deletions/cancel-organization-deletion/cancel-organization-deletion.use-case.js';
import { CompleteDueOrganizationDeletions } from '../../../../application/use-cases/commands/organization-deletions/complete-due-organization-deletions/complete-due-organization-deletions.use-case.js';
import { EraseDeletedOrganizations } from '../../../../application/use-cases/commands/organization-deletions/erase-deleted-organizations/erase-deleted-organizations.use-case.js';
import { ScheduleOrganizationDeletion } from '../../../../application/use-cases/commands/organization-deletions/schedule-organization-deletion/schedule-organization-deletion.use-case.js';
import { CheckOrganizationDeletionsServed } from '../../../../application/use-cases/queries/organization-deletions/check-organization-deletions-served/check-organization-deletions-served.use-case.js';
import { GetOrganizationDeletionStates } from '../../../../application/use-cases/queries/organization-deletions/get-organization-deletion-states/get-organization-deletion-states.use-case.js';
import { ListPendingOrganizationDeletions } from '../../../../application/use-cases/queries/organization-deletions/list-pending-organization-deletions/list-pending-organization-deletions.use-case.js';
import { AuthenticatedPendingDeletionCursor } from '../../../../infrastructure/persistence/drizzle/mappers/organization-deletions/pending-deletion-cursor.mapper.js';
import { GetOrganizationDeletionImpact } from '../../../../application/use-cases/queries/organization-deletions/get-organization-deletion-impact/get-organization-deletion-impact.use-case.js';
import { ListDeletedOrganizations } from '../../../../application/use-cases/queries/organization-deletions/list-deleted-organizations/list-deleted-organizations.use-case.js';
import { ListOwnedOrganizationDeletions } from '../../../../application/use-cases/queries/organization-deletions/list-owned-organization-deletions/list-owned-organization-deletions.use-case.js';
import { DeletedOrganizationCursor } from '../../../../presentation/http/mappers/organization-deletions/deleted-organization-cursor.mapper.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/**
 * Constant organizationDeletionProviders
 *
 * @description
 * The use cases of the deletion of an organization, the rollout switch of its routes,
 * `ORGANIZATION_DELETION_ENABLED`, and the authenticated cursor of the deleted organizations,
 * signed with `SEARCH_PROJECTION_CURSOR_SECRET`.
 *
 * @type {readonly FactoryProvider[]}
 */
export const organizationDeletionProviders: readonly FactoryProvider[] = [
  {
    provide: CheckOrganizationDeletionsServed,
    inject: [CONFIG],
    useFactory: (config: AppConfig): CheckOrganizationDeletionsServed =>
      new CheckOrganizationDeletionsServed(config.ORGANIZATION_DELETION_ENABLED),
  },
  {
    provide: DeletedOrganizationCursor,
    inject: [CONFIG],
    useFactory: (config: AppConfig): DeletedOrganizationCursor =>
      new DeletedOrganizationCursor(config.SEARCH_PROJECTION_CURSOR_SECRET),
  },
  {
    provide: AuthenticatedPendingDeletionCursor,
    inject: [CONFIG],
    useFactory: (config: AppConfig): AuthenticatedPendingDeletionCursor =>
      new AuthenticatedPendingDeletionCursor(config.SEARCH_PROJECTION_CURSOR_SECRET),
  },
  {
    provide: ListPendingOrganizationDeletions,
    inject: [UNIT_OF_WORK, AuthenticatedPendingDeletionCursor],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      cursor: AuthenticatedPendingDeletionCursor,
    ): ListPendingOrganizationDeletions => new ListPendingOrganizationDeletions(unitOfWork, cursor),
  },
  {
    provide: GetOrganizationDeletionStates,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): GetOrganizationDeletionStates =>
      new GetOrganizationDeletionStates(unitOfWork),
  },
  {
    provide: GetOrganizationDeletionImpact,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): GetOrganizationDeletionImpact =>
      new GetOrganizationDeletionImpact(unitOfWork),
  },
  {
    provide: ScheduleOrganizationDeletion,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): ScheduleOrganizationDeletion =>
      new ScheduleOrganizationDeletion(unitOfWork, clock),
  },
  {
    provide: ListOwnedOrganizationDeletions,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
    ): ListOwnedOrganizationDeletions => new ListOwnedOrganizationDeletions(unitOfWork, clock),
  },
  {
    provide: CancelOrganizationDeletion,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): CancelOrganizationDeletion =>
      new CancelOrganizationDeletion(unitOfWork, clock),
  },
  {
    provide: ListDeletedOrganizations,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): ListDeletedOrganizations =>
      new ListDeletedOrganizations(unitOfWork),
  },
  {
    provide: CompleteDueOrganizationDeletions,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
    ): CompleteDueOrganizationDeletions => new CompleteDueOrganizationDeletions(unitOfWork, clock),
  },
  {
    provide: EraseDeletedOrganizations,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): EraseDeletedOrganizations =>
      new EraseDeletedOrganizations(unitOfWork),
  },
];
