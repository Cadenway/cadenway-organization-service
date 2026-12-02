import { ScheduleOrganizationDeletionInternalBody } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

/**
 * Class ScheduleOrganizationDeletionBody
 *
 * @description
 * The body of `POST /internal/v1/organization/deletion` (`OrganizationDeletionRequest`, no other
 * member).
 */
export class ScheduleOrganizationDeletionBody extends zodDto(
  z.strictObject(ScheduleOrganizationDeletionInternalBody.shape),
) {}
