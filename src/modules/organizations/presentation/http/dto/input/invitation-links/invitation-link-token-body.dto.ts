import { InspectInvitationLinkInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

/**
 * Class InvitationLinkTokenBody
 *
 * @description
 * The body of the inspection and of the acceptance of an invitation link
 * (`InvitationLinkTokenRequest`): any string is accepted as the token, and the use case answers a
 * malformed one as an unknown one.
 */
export class InvitationLinkTokenBody extends zodDto(
  z.strictObject(InspectInvitationLinkInternalBody.shape),
) {}
