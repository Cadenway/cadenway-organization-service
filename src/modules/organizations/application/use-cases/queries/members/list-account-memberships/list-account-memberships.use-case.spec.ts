import { describe, expect, it, vi } from 'vitest';

import type { AccountMembershipsReader } from '../../../../ports/outbound/persistence/members/account-memberships-reader.port.js';
import { ListAccountMemberships } from './list-account-memberships.use-case.js';

describe('ListAccountMemberships', () => {
  const userId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
  const atelierNord = {
    organizationId: '019a7001-2b3c-7d4e-8f5a-6b7c8d9e0f12',
    memberId: '019a7021-2b3c-7d4e-8f5a-6b7c8d9e0f12',
  };
  const lumen = {
    organizationId: '019a7002-2b3c-7d4e-8f5a-6b7c8d9e0f12',
    memberId: '019a7022-2b3c-7d4e-8f5a-6b7c8d9e0f12',
  };

  it('continues after the last organization only when the lookahead row exists', async () => {
    const read = vi.fn<AccountMembershipsReader['read']>().mockResolvedValue([atelierNord, lumen]);
    const query = new ListAccountMemberships({ read });

    await expect(query.execute({ userId, after: null, limit: 1 })).resolves.toEqual({
      items: [atelierNord],
      next: { key: atelierNord.organizationId, id: atelierNord.memberId },
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(userId, null, 2);
  });

  it('resumes after the organization of the position and ends without a lookahead', async () => {
    const read = vi.fn<AccountMembershipsReader['read']>().mockResolvedValue([lumen]);
    const query = new ListAccountMemberships({ read });
    const after = { key: atelierNord.organizationId, id: atelierNord.memberId };

    await expect(query.execute({ userId, after, limit: 100 })).resolves.toEqual({
      items: [lumen],
      next: null,
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(userId, atelierNord.organizationId, 101);
  });

  it('answers an empty last page for an account without active memberships', async () => {
    const read = vi.fn<AccountMembershipsReader['read']>().mockResolvedValue([]);
    const query = new ListAccountMemberships({ read });

    await expect(query.execute({ userId, after: null, limit: 50 })).resolves.toEqual({
      items: [],
      next: null,
    });
  });

  it.each([0, 101, 1.5, Number.NaN])('refuses the page size %s before reading', async (limit) => {
    const read = vi.fn<AccountMembershipsReader['read']>();
    const query = new ListAccountMemberships({ read });

    await expect(query.execute({ userId, after: null, limit })).rejects.toThrow(RangeError);
    expect(read).not.toHaveBeenCalled();
  });
});
