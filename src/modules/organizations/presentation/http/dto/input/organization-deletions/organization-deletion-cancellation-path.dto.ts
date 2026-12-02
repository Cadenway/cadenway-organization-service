import { CancelOrganizationDeletionInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class OrganizationDeletionCancellationPath
 *
 * @description
 * The path of the cancellation of a deletion: the account and the deletion.
 */
export class OrganizationDeletionCancellationPath extends zodDto(
  CancelOrganizationDeletionInternalParams,
) {}
