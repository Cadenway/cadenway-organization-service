import { describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS, categoryOf } from '../../value-objects/audit/audit-action.value-object.js';
import { AUDIT_CATEGORIES } from '../../value-objects/audit/audit-category.value-object.js';
import {
  auditRetentionDaysOf,
  auditRetentionStart,
  visibleAuditRetentionDays,
} from './audit-retention.policy.js';

describe('audit retention', () => {
  it('keeps 730 days on enterprise and 90 days on any other plan, an unknown one included', () => {
    expect(auditRetentionDaysOf('enterprise')).toBe(730);
    expect(auditRetentionDaysOf('team')).toBe(90);
    expect(auditRetentionDaysOf('free')).toBe(90);
    expect(auditRetentionDaysOf('future-plan')).toBe(90);
  });

  it('starts the kept period the retention before the read', () => {
    const now = new Date('2026-11-08T09:00:00Z');

    expect(auditRetentionStart(90, now)).toEqual(new Date('2026-08-10T09:00:00Z'));
    expect(auditRetentionStart(730, now)).toEqual(new Date('2024-11-08T09:00:00Z'));
  });

  it('shows the longest retention without a projected plan, so nothing the purge keeps is hidden', () => {
    expect(visibleAuditRetentionDays(null)).toBe(730);
    expect(visibleAuditRetentionDays('free')).toBe(90);
    expect(visibleAuditRetentionDays('enterprise')).toBe(730);
  });
});

describe('audit actions', () => {
  it('files every action of the contract under one of its categories', () => {
    expect(AUDIT_ACTIONS).toHaveLength(16);
    for (const action of AUDIT_ACTIONS) {
      expect(AUDIT_CATEGORIES).toContain(categoryOf(action));
    }
    expect(categoryOf('member.role-changed')).toBe('members');
    expect(categoryOf('invitation-link.created')).toBe('invitations');
    expect(categoryOf('organization.ownership-transferred')).toBe('organization');
    expect(categoryOf('quota.threshold-reached')).toBe('billing');
  });
});
