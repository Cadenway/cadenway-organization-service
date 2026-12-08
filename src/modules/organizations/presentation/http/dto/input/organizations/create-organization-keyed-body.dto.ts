import { CreateOrganizationKeyedInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class CreateOrganizationKeyedBody
 *
 * @description
 * Body of `POST /internal/v1/organization-creations`, the creation form as
 * `POST /internal/v1/organizations` takes it, validated with the schema of the contract, its
 * defaults included.
 */
export class CreateOrganizationKeyedBody extends zodDto(CreateOrganizationKeyedInternalBody) {}
