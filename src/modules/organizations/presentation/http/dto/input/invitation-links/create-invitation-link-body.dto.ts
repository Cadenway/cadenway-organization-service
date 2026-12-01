import { CreateInvitationLinkInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

/**
 * Class CreateInvitationLinkBody
 *
 * @description
 * The body of `POST /internal/v1/organization/invitation-link` (`InvitationLinkCreation`), its
 * members optional and no other member accepted.
 */
export class CreateInvitationLinkBody extends zodDto(
  z.strictObject(CreateInvitationLinkInternalBody.shape),
) {}
