import { ExportAuditLogInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { zodDto } from '@cadenway/nest-common';
import { z } from 'zod';

import { listParameter } from '../../../validation/queries/query-parameter.validation.js';

/**
 * The query of `GET /internal/v1/audit-log/export` (`exportAuditLogInternal`): the generated
 * validator, with `category` split on its commas (`style: form`, `explode: false`).
 */
export class ExportAuditLogQuery extends zodDto(
  z.object({
    ...ExportAuditLogInternalQueryParams.shape,
    category: listParameter(ExportAuditLogInternalQueryParams.shape.category),
  }),
) {}
