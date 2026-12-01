import { ListAuditLogInternalQueryParams } from '@cadenway/contracts/validators/internal/organization-service';
import { describe, expect, it } from 'vitest';

import { auditCategoryParameter } from './audit-category.validation.js';

describe('category filter of the audit log', () => {
  const category = auditCategoryParameter(ListAuditLogInternalQueryParams.shape.category);

  it('splits the categories on their commas', () => {
    expect(category.parse('members,billing')).toEqual(['members', 'billing']);
    expect(category.parse(undefined)).toBeUndefined();
  });

  it('refuses a category given twice and an unknown one', () => {
    expect(category.safeParse('members,members').success).toBe(false);
    expect(category.safeParse('security').success).toBe(false);
  });
});
