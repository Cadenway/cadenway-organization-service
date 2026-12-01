import { AcceptInvitationLinkInternalParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class InvitationLinkAcceptancePath
 *
 * @description
 * The path of `POST /internal/v1/users/{userId}/invitation-links/acceptance`.
 */
export class InvitationLinkAcceptancePath extends zodDto(AcceptInvitationLinkInternalParams) {}
