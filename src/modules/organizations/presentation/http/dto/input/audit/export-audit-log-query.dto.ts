import { ExportAuditLogInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

import { auditCategoryParameter } from '../../../validation/audit/audit-category.validation.js';

/**
 * The query of `GET /internal/v1/audit-log/export` (`exportAuditLogInternal`): the generated
 * validator, with `category` split on its commas (`style: form`, `explode: false`) and each category
 * allowed once.
 */
export class ExportAuditLogQuery extends zodDto(
  z.object({
    ...ExportAuditLogInternalQueryParams.shape,
    category: auditCategoryParameter(ExportAuditLogInternalQueryParams.shape.category),
  }),
) {}
