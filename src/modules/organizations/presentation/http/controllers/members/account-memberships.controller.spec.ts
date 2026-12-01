import { encodeCursor, InternalTokenGuard, ZodValidationPipe } from '@cadenway/nest-common';
import type { InternalPrincipal, InternalTokenVerifier } from '@cadenway/nest-common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import type { AccountMembershipsReader } from '../../../../application/ports/outbound/persistence/members/account-memberships-reader.port.js';
import { ListAccountMemberships } from '../../../../application/use-cases/queries/members/list-account-memberships/list-account-memberships.use-case.js';
import { AccountMembershipsPath } from '../../dto/input/members/account-memberships-path.dto.js';
import { AccountMembershipsQuery } from '../../dto/input/members/account-memberships-query.dto.js';
import { AccountMembershipsController } from './account-memberships.controller.js';

const userId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const otherUserId = '019a5f3c-9e1f-7b2a-8c3d-4e5f6a7b8c31';
const atelierNord = {
  organizationId: '019a7001-2b3c-7d4e-8f5a-6b7c8d9e0f12',
  memberId: '019a7021-2b3c-7d4e-8f5a-6b7c8d9e0f12',
};
const lumen = {
  organizationId: '019a7002-2b3c-7d4e-8f5a-6b7c8d9e0f12',
  memberId: '019a7022-2b3c-7d4e-8f5a-6b7c8d9e0f12',
};
const realtime: Pick<InternalPrincipal, 'issuer' | 'actor' | 'organizationId' | 'role' | 'scopes'> =
  {
    issuer: 'realtime-gateway',
    actor: { type: 'system', id: 'realtime-gateway' },
    organizationId: null,
    role: null,
    scopes: [],
  };

/** The execution context through which the kit's guard attaches a verified principal. */
function context(request: object): ExecutionContext {
  return {
    getClass: () => AccountMembershipsController,
    getHandler: () =>
      Object.getOwnPropertyDescriptor(AccountMembershipsController.prototype, 'list')
        ?.value as unknown,
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** Runs the shared token guard for a principal and returns the request it verified. */
async function guarded(principal: object): Promise<{ readonly request: object }> {
  const request = { headers: { authorization: 'Bearer signed' } };
  const verifier = { verify: vi.fn().mockResolvedValue(principal) };
  const guard = new InternalTokenGuard(
    verifier as unknown as InternalTokenVerifier,
    new Reflector(),
  );
  await guard.canActivate(context(request));
  return { request };
}

/** Builds the real query over a controlled reader. */
function fixture() {
  const read = vi.fn<AccountMembershipsReader['read']>();
  const controller = new AccountMembershipsController(new ListAccountMemberships({ read }));
  return { controller, read };
}

describe('AccountMembershipsController', () => {
  it('admits only the realtime-gateway issuer with a system actor on the shared guard', async () => {
    await expect(guarded(realtime)).resolves.toBeDefined();
    await expect(
      guarded({
        ...realtime,
        issuer: 'search-service',
        actor: { type: 'system', id: 'search-service' },
      }),
    ).rejects.toMatchObject({ problem: { status: 403, code: 'auth.issuer-not-allowed' } });
    await expect(
      guarded({ ...realtime, actor: { type: 'user', id: userId } }),
    ).rejects.toMatchObject({ problem: { status: 403, code: 'auth.actor-not-allowed' } });
  });

  it.each([
    [
      'another system actor',
      { actor: { type: 'system', id: 'task-service' } },
      'auth.actor-not-allowed',
    ],
    ['a delegated role', { role: 'owner' }, 'auth.actor-not-allowed'],
    ['scopes', { scopes: ['members:read'] }, 'auth.actor-not-allowed'],
    [
      'an organization',
      { organizationId: atelierNord.organizationId },
      'auth.organization-not-allowed',
    ],
  ])('refuses a token with %s before reading', async (_case, change, code) => {
    const { controller, read } = fixture();
    const { request } = await guarded({ ...realtime, ...change });

    await expect(controller.list({ userId }, { limit: 50 }, request)).rejects.toMatchObject({
      problem: { status: 403, code },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('pages the memberships with a cursor bound to the account', async () => {
    const { controller, read } = fixture();
    const { request } = await guarded(realtime);
    read.mockResolvedValueOnce([atelierNord, lumen]).mockResolvedValueOnce([lumen]);

    const first = await controller.list({ userId }, { limit: 1 }, request);
    expect(first.items).toEqual([atelierNord]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await controller.list(
      { userId: userId.toUpperCase() },
      { limit: 1, cursor: first.nextCursor ?? undefined },
      request,
    );
    expect(second).toEqual({ items: [lumen], nextCursor: null });
    expect(read).toHaveBeenLastCalledWith(userId.toUpperCase(), atelierNord.organizationId, 2);

    await expect(
      controller.list(
        { userId: otherUserId },
        { limit: 1, cursor: first.nextCursor ?? undefined },
        request,
      ),
    ).rejects.toMatchObject({ problem: { status: 400, code: 'request.invalid' } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a malformed cursor', 'not-a-cursor'],
    [
      'a cursor whose key is not an organization ID',
      encodeCursor(
        { sort: ["' or true --"], id: atelierNord.memberId },
        { list: 'account-memberships', userId },
      ),
    ],
    [
      'a cursor of another list',
      encodeCursor(
        { sort: [atelierNord.organizationId], id: atelierNord.memberId },
        { list: 'my-organizations' },
      ),
    ],
  ])('answers 400 to %s without reading', async (_case, cursor) => {
    const { controller, read } = fixture();
    const { request } = await guarded(realtime);

    await expect(controller.list({ userId }, { limit: 1, cursor }, request)).rejects.toMatchObject({
      problem: { status: 400, code: 'request.invalid' },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('answers 503 organization.unavailable when the snapshot cannot be read', async () => {
    const { controller, read } = fixture();
    const { request } = await guarded(realtime);
    read.mockRejectedValueOnce(new Error('connection terminated'));

    await expect(controller.list({ userId }, { limit: 50 }, request)).rejects.toMatchObject({
      problem: { status: 503, code: 'organization.unavailable' },
    });
  });

  it('validates the path and the query with the generated contract validators', () => {
    const path = new ZodValidationPipe(AccountMembershipsPath.schema);
    const query = new ZodValidationPipe(AccountMembershipsQuery.schema);

    expect(() => path.transform({ userId: 'CM' }, { type: 'param' })).toThrow();
    expect(query.transform({}, { type: 'query' })).toEqual({ limit: 50 });
    expect(() => query.transform({ limit: '101' }, { type: 'query' })).toThrow();
    expect(() =>
      query.transform({ organizationId: lumen.organizationId }, { type: 'query' }),
    ).toThrow();
  });
});
