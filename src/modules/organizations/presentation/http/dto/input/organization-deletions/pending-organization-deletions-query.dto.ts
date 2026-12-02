import { ListPendingOrganizationDeletionsInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/** Validates the pending-deletion export query against the installed contract. */
export class PendingOrganizationDeletionsQuery extends zodDto(
  ListPendingOrganizationDeletionsInternalQueryParams,
) {}
