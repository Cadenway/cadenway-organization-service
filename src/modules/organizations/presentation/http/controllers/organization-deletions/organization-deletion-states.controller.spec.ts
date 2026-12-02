import {
  GetOrganizationDeletionStatesInternalResponse,
  ListPendingOrganizationDeletionsInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import { InternalTokenGuard, ZodValidationPipe } from '@cadenway/nest-common';
import type { InternalPrincipal, InternalTokenVerifier } from '@cadenway/nest-common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import type { GetOrganizationDeletionStates } from '../../../../application/use-cases/queries/organization-deletions/get-organization-deletion-states/get-organization-deletion-states.use-case.js';
import type { ListPendingOrganizationDeletions } from '../../../../application/use-cases/queries/organization-deletions/list-pending-organization-deletions/list-pending-organization-deletions.use-case.js';
import { OrganizationDeletionStatesLookupBody } from '../../dto/input/organization-deletions/organization-deletion-states-lookup-body.dto.js';
import { PendingOrganizationDeletionsQuery } from '../../dto/input/organization-deletions/pending-organization-deletions-query.dto.js';
import { OrganizationDeletionStatesController } from './organization-deletion-states.controller.js';

const organizationId = '019a7001-2b3c-7d4e-8f5a-6b7c8d9e0f12';
const deletionId = '019a7002-2b3c-7d4e-8f5a-6b7c8d9e0f12';
const principal = {
  issuer: 'task-service',
  actor: { type: 'system' as const, id: 'task-service' },
  organizationId: null,
  role: null,
  scopes: [],
};

/** Creates a request authenticated by the shared guard. */
async function verifiedRequest(
  handler: 'list' | 'lookup',
  identity: Pick<
    InternalPrincipal,
    'actor' | 'organizationId' | 'role' | 'scopes' | 'issuer'
  > = principal,
): Promise<object> {
  const request = { headers: { authorization: 'Bearer signed' } };
  const verifier = { verify: vi.fn().mockResolvedValue(identity) };
  const guard = new InternalTokenGuard(
    verifier as unknown as InternalTokenVerifier,
    new Reflector(),
  );
  const context = {
    getClass: () => OrganizationDeletionStatesController,
    getHandler: () =>
      Object.getOwnPropertyDescriptor(OrganizationDeletionStatesController.prototype, handler)
        ?.value as unknown,
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await guard.canActivate(context);
  return request;
}

describe('OrganizationDeletionStatesController', () => {
  it('maps both read results to the published response schemas', async () => {
    const pending = {
      execute: vi.fn().mockResolvedValue({
        items: [
          {
            organizationId,
            deletionId,
            deletionSequence: 1,
            deleteAt: new Date('2027-01-01T10:00:00Z'),
          },
        ],
        nextCursor: null,
      }),
    };
    const states = {
      execute: vi.fn().mockResolvedValue({
        items: [
          {
            organizationId,
            status: 'pending-deletion',
            deletionSequence: 1,
            pendingDeletion: { deletionId, deleteAt: new Date('2027-01-01T10:00:00Z') },
          },
        ],
        unknown: [],
      }),
    };
    const controller = new OrganizationDeletionStatesController(
      pending as unknown as ListPendingOrganizationDeletions,
      states as unknown as GetOrganizationDeletionStates,
    );
    const page = await controller.list({ limit: 50 }, await verifiedRequest('list'));
    expect(ListPendingOrganizationDeletionsInternalResponse.parse(page)).toEqual(page);
    const result = await controller.lookup(
      { organizationIds: [organizationId] },
      await verifiedRequest('lookup'),
    );
    expect(GetOrganizationDeletionStatesInternalResponse.parse(result)).toEqual(result);
  });

  it('refuses scoped or delegated system tokens and conceals database failures', async () => {
    const pending = { execute: vi.fn().mockRejectedValue(new Error('database unavailable')) };
    const states = { execute: vi.fn() };
    const controller = new OrganizationDeletionStatesController(
      pending as unknown as ListPendingOrganizationDeletions,
      states as unknown as GetOrganizationDeletionStates,
    );
    const scoped = await verifiedRequest('list', { ...principal, organizationId });
    await expect(controller.list({ limit: 50 }, scoped)).rejects.toMatchObject({
      problem: { status: 403, code: 'auth.organization-not-allowed' },
    });
    const delegated = await verifiedRequest('lookup', {
      ...principal,
      actor: { type: 'system', id: 'different' },
    });
    await expect(
      controller.lookup({ organizationIds: [organizationId] }, delegated),
    ).rejects.toMatchObject({ problem: { status: 403, code: 'auth.actor-not-allowed' } });
    await expect(
      controller.list({ limit: 50 }, await verifiedRequest('list')),
    ).rejects.toMatchObject({ problem: { status: 503, code: 'organization.unavailable' } });
  });

  it('validates strict lookup bodies and export query bounds using generated validators', () => {
    const pipe = new ZodValidationPipe();
    const body = { type: 'body' as const, metatype: OrganizationDeletionStatesLookupBody };
    const query = { type: 'query' as const, metatype: PendingOrganizationDeletionsQuery };
    expect(pipe.transform({ organizationIds: [organizationId] }, body)).toEqual({
      organizationIds: [organizationId],
    });
    for (const value of [
      { organizationIds: [] },
      { organizationIds: ['invalid'] },
      { organizationIds: [organizationId], extra: true },
      { organizationIds: Array(101).fill(organizationId) },
    ])
      expect(() => pipe.transform(value, body)).toThrow();
    expect(pipe.transform({}, query)).toEqual({ limit: 50 });
    for (const value of [{ limit: '0' }, { limit: '101' }, { cursor: '' }])
      expect(() => pipe.transform(value, query)).toThrow();
  });
});
