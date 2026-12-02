import { GetOrganizationDeletionStatesInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/** Validates the strict deletion-state lookup body against the installed contract. */
export class OrganizationDeletionStatesLookupBody extends zodDto(
  GetOrganizationDeletionStatesInternalBody.strict(),
) {}
