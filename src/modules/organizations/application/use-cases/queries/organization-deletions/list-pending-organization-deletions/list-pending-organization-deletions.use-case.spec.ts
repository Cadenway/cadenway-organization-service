import { expect, it } from 'vitest';

import { atelierNord, CAMILLE } from '../../../organizations.scenario.fixture.js';
import { ScheduleOrganizationDeletion } from '../../../commands/organization-deletions/schedule-organization-deletion/schedule-organization-deletion.use-case.js';
import { ListPendingOrganizationDeletions } from './list-pending-organization-deletions.use-case.js';

it('pages pending deletions by organization id and ends with a null cursor', async () => {
  const scenario = await atelierNord();
  const scheduled = await new ScheduleOrganizationDeletion(scenario.store, scenario.clock).execute({
    actorUserId: CAMILLE.id,
    organizationId: scenario.organizationId,
    idempotencyKey: 'deletion',
    expectedVersion: null,
    confirmationName: 'Atelier Nord',
  });
  const organization = scenario.store.tables.organizations.get(scenario.organizationId);
  const deletion = scenario.store.tables.deletions.get(scheduled.id);
  if (organization === undefined || deletion === undefined) throw new Error('Missing fixture');
  const otherId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  scenario.store.tables.organizations.set(otherId, { ...organization, id: otherId });
  scenario.store.tables.deletions.set(otherId, {
    ...deletion,
    id: otherId,
    organizationId: otherId,
  });
  scenario.clock.advance(31 * 24 * 60 * 60 * 1000);
  const cursor = {
    read: (value: string | undefined): string | null => value ?? null,
    write: (value: string | null): string | null => value,
  };
  const list = new ListPendingOrganizationDeletions(scenario.store, cursor);
  const first = await list.execute({ limit: 1 });
  expect(first.items).toHaveLength(1);
  expect(first.items[0]).toMatchObject({
    organizationId: scenario.organizationId,
    deletionSequence: 1,
    deletionId: scheduled.id,
  });
  expect(first.nextCursor).toBe(scenario.organizationId);
  const second = await list.execute({ limit: 1, cursor: first.nextCursor ?? '' });
  expect(second.items).toHaveLength(1);
  expect(second.items[0]?.organizationId).toBe(otherId);
  expect(second.nextCursor).toBeNull();
  for (const limit of [0, 101, 1.5])
    await expect(list.execute({ limit })).rejects.toThrow(RangeError);
});
