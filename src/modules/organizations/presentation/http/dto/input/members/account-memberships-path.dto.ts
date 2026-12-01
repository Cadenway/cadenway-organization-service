import { ListAccountMembershipsInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/** Path of `/internal/v1/users/{userId}/memberships`: a UUID, else `400 request.invalid`. */
export class AccountMembershipsPath extends zodDto(ListAccountMembershipsInternalParams) {}
