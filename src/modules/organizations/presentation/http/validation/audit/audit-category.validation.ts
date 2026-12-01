import type { z } from 'zod';

import { listParameter } from '../queries/query-parameter.validation.js';

/**
 * The `category` filter of the audit log: the generated validator of the contract, split on its
 * commas (`style: form`, `explode: false`), and refusing a category given twice, as
 * `uniqueItems: true` of `AuditCategoryFilter` requires and the generated validator does not check.
 *
 * @param {TSchema} schema - The generated validator of the parameter.
 * @returns {z.ZodType<z.output<TSchema>>} The validator of the query parameter.
 */
export function auditCategoryParameter<TSchema extends z.ZodType<readonly string[] | undefined>>(
  schema: TSchema,
): z.ZodType<z.output<TSchema>> {
  return listParameter(schema).refine(
    (categories: z.output<TSchema>): boolean =>
      categories === undefined || new Set(categories).size === categories.length,
    { error: 'Expected each category once.' },
  );
}
