import { expect, it } from 'vitest';

import { atelierNord, CAMILLE } from '../../../organizations.scenario.fixture.js';
import { CancelOrganizationDeletion } from '../cancel-organization-deletion/cancel-organization-deletion.use-case.js';
import { ScheduleOrganizationDeletion } from '../schedule-organization-deletion/schedule-organization-deletion.use-case.js';
import { CompleteDueOrganizationDeletions } from './complete-due-organization-deletions.use-case.js';

it('keeps the final sequence after a cancelled and rescheduled deletion', async () => {
  const scenario = await atelierNord();
  const schedule = new ScheduleOrganizationDeletion(scenario.store, scenario.clock);
  const input = {
    actorUserId: CAMILLE.id,
    organizationId: scenario.organizationId,
    idempotencyKey: 'first-deletion',
    expectedVersion: null,
    confirmationName: 'Atelier Nord',
  };
  const first = await schedule.execute(input);
  await new CancelOrganizationDeletion(scenario.store, scenario.clock).execute({
    actorUserId: CAMILLE.id,
    userId: CAMILLE.id,
    deletionId: first.id,
  });
  await schedule.execute({ ...input, idempotencyKey: 'second-deletion' });
  scenario.clock.advance(30 * 24 * 60 * 60 * 1000);

  const complete = new CompleteDueOrganizationDeletions(scenario.store, scenario.clock);
  expect(await complete.execute(new AbortController().signal)).toBe(1);
  expect(scenario.store.tables.tombstones.get(scenario.organizationId)).toMatchObject({
    deletionSequence: 4,
  });
  expect(scenario.store.eventsNamed('organization.deleted.v1')).toEqual([
    expect.objectContaining({
      payload: expect.objectContaining({ deletionSequence: 4 }) as unknown,
    }),
  ]);
  expect(await complete.execute(new AbortController().signal)).toBe(0);
});
