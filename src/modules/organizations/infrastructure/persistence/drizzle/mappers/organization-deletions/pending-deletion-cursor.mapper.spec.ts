import { expect, it } from 'vitest';

import { DeletedOrganizationCursor } from '../../../../../presentation/http/mappers/organization-deletions/deleted-organization-cursor.mapper.js';
import { AuthenticatedPendingDeletionCursor } from './pending-deletion-cursor.mapper.js';

it('authenticates its own cursor and refuses a cursor of another operation', () => {
  const key = Buffer.alloc(32, 1).toString('base64url');
  const cursor = new AuthenticatedPendingDeletionCursor(key);
  const organizationId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
  expect(cursor.read(cursor.write(organizationId) ?? '')).toBe(organizationId);
  const foreign = new DeletedOrganizationCursor(key).write({
    organizationId,
    deletedAt: new Date('2026-01-01T00:00:00Z'),
  });
  expect(() => cursor.read(foreign ?? '')).toThrow();
});
