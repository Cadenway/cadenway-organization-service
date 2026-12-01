import { ListAuditLogInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

import { auditCategoryParameter } from '../../../validation/audit/audit-category.validation.js';

/**
 * The query of `GET /internal/v1/audit-log` (`listAuditLogInternal`): the generated validator, with
 * `category` split on its commas (`style: form`, `explode: false`).
 */
export class ListAuditLogQuery extends zodDto(
  z.object({
    ...ListAuditLogInternalQueryParams.shape,
    category: auditCategoryParameter(ListAuditLogInternalQueryParams.shape.category),
  }),
) {}
