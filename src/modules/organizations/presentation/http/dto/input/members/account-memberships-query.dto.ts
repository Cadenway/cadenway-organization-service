import { ListAccountMembershipsInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/** The `cursor` and `limit` of the contract; an unknown parameter answers `400 request.invalid`. */
export class AccountMembershipsQuery extends zodDto(
  ListAccountMembershipsInternalQueryParams.strict(),
) {}
