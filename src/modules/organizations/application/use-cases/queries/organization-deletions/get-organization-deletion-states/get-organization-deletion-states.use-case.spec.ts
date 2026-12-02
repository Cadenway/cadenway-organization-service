import { expect, it, vi } from 'vitest';

import { atelierNord, CAMILLE } from '../../../organizations.scenario.fixture.js';
import { ScheduleOrganizationDeletion } from '../../../commands/organization-deletions/schedule-organization-deletion/schedule-organization-deletion.use-case.js';
import { GetOrganizationDeletionStates } from './get-organization-deletion-states.use-case.js';

it('returns active, pending, deleted and unknown states once each in a repeatable-read snapshot', async () => {
  const scenario = await atelierNord();
  const organization = scenario.store.tables.organizations.get(scenario.organizationId);
  if (organization === undefined) throw new Error('Missing fixture');
  const activeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const deletedId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const historicalId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const unknownId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  scenario.store.tables.organizations.set(activeId, {
    ...organization,
    id: activeId,
    slug: 'active-other',
    deletionSequence: 2,
  });
  scenario.store.tables.organizations.set(deletedId, {
    ...organization,
    id: deletedId,
    slug: 'deleted-other',
    lifecycle: 'deleted',
    deletionSequence: 4,
  });
  scenario.store.tables.tombstones.set(deletedId, {
    organizationId: deletedId,
    deletionSequence: 4,
    deletedAt: scenario.clock.now(),
    ownerUserId: CAMILLE.id,
    name: 'Atelier Nord',
  });
  scenario.store.tables.tombstones.set(historicalId, {
    organizationId: historicalId,
    deletionSequence: null,
    deletedAt: scenario.clock.now(),
    ownerUserId: CAMILLE.id,
    name: 'Atelier Nord',
  });
  const scheduled = await new ScheduleOrganizationDeletion(scenario.store, scenario.clock).execute({
    actorUserId: CAMILLE.id,
    organizationId: scenario.organizationId,
    idempotencyKey: 'deletion',
    expectedVersion: null,
    confirmationName: 'Atelier Nord',
  });
  const run = vi.spyOn(scenario.store, 'runAcrossOrganizations');
  const result = await new GetOrganizationDeletionStates(scenario.store).execute({
    organizationIds: [
      activeId,
      activeId.toUpperCase(),
      scenario.organizationId,
      deletedId,
      historicalId,
      unknownId,
      unknownId.toUpperCase(),
    ],
  });
  expect(result.items).toEqual(
    expect.arrayContaining([
      { organizationId: activeId, status: 'active', deletionSequence: 2, pendingDeletion: null },
      {
        organizationId: scenario.organizationId,
        status: 'pending-deletion',
        deletionSequence: 1,
        pendingDeletion: { deletionId: scheduled.id, deleteAt: new Date(scheduled.deleteAt) },
      },
      { organizationId: deletedId, status: 'deleted', deletionSequence: 4, pendingDeletion: null },
      {
        organizationId: historicalId,
        status: 'deleted',
        deletionSequence: null,
        pendingDeletion: null,
      },
    ]),
  );
  expect(result.items).toHaveLength(4);
  expect(result.unknown).toEqual([unknownId]);
  expect(run).toHaveBeenCalledWith(expect.any(Function), {
    readOnly: true,
    isolationLevel: 'repeatable read',
  });
});

it('rejects empty requests and more than 100 ids before deduplication', async () => {
  const scenario = await atelierNord();
  const lookup = new GetOrganizationDeletionStates(scenario.store);
  expect(() => lookup.execute({ organizationIds: [] })).toThrow(RangeError);
  expect(() =>
    lookup.execute({ organizationIds: Array.from({ length: 101 }, () => scenario.organizationId) }),
  ).toThrow(RangeError);
  await expect(
    lookup.execute({ organizationIds: Array.from({ length: 100 }, () => scenario.organizationId) }),
  ).resolves.toMatchObject({ items: [{ organizationId: scenario.organizationId }] });
});
