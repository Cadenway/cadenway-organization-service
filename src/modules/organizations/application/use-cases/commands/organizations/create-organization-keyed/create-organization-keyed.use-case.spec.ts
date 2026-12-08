import { beforeEach, describe, expect, it } from 'vitest';

import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import { KeyedOrganizationCreationAdmissionBusyError } from '../../../../models/organizations/keyed-organization-creation-admission-busy.model.js';
import type { AdmissionPacing } from '../../../../models/invitations/admission-pacing.model.js';
import { FixedClock, InMemoryOrganizations } from '../../../organizations.fixture.js';
import type { CreateOrganizationKeyedInput } from './create-organization-keyed.input.js';
import type { CreateOrganizationKeyedOutput } from './create-organization-keyed.output.js';
import { CreateOrganizationKeyed } from './create-organization-keyed.use-case.js';

/** Camille Martin, the creator of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** When the requests arrive: 8 December 2026, 10:00 in Paris. */
const NOW: string = '2026-12-08T09:00:00Z';

/** One minute, in milliseconds. */
const MINUTE: number = 60_000;

/**
 * A UUIDv7 carrying an instant, distinct per suffix.
 *
 * @param instant - The instant of the key, in epoch milliseconds.
 * @param suffix - What tells keys of one instant apart.
 * @returns The key.
 */
function keyAt(instant: number, suffix: number = 1): string {
  const hex: string = instant.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7a3c-9e1f-${String(suffix).padStart(12, '0')}`;
}

/** Pacing that never waits, giving up after the first busy attempt. */
const NO_WAIT: AdmissionPacing = {
  waitMs: 0,
  pause: (): Promise<void> => Promise.resolve(),
  jitter: (): number => 0,
};

describe('CreateOrganizationKeyed', () => {
  let store: InMemoryOrganizations;
  let clock: FixedClock;
  let create: CreateOrganizationKeyed;
  let form: CreateOrganizationKeyedInput;

  beforeEach(() => {
    store = new InMemoryOrganizations().withAccount(
      CAMILLE_ID,
      'Camille Martin',
      'camille.martin@ateliernord.fr',
    );
    clock = new FixedClock(NOW);
    store.databaseClock = clock;
    create = new CreateOrganizationKeyed(store, clock, 100, NO_WAIT);
    form = {
      actorUserId: CAMILLE_ID,
      idempotencyKey: keyAt(Date.parse(NOW)),
      name: 'Atelier Nord',
      slug: null,
      teamSize: '6-20',
      primaryUse: 'product-engineering',
      inviteEmails: ['ines.robert@ateliernord.fr'],
    };
  });

  it('creates the organization and records its answer under the key', async () => {
    const output: CreateOrganizationKeyedOutput = await create.execute(form);

    expect(output.keyStatus).toBe('recorded');
    expect(output.answer).toMatchObject({
      kind: 'created',
      created: { organization: { name: 'Atelier Nord', slug: 'atelier-nord', role: 'owner' } },
    });
    expect(store.tables.organizations.size).toBe(1);
    expect([...store.tables.creationReplays.values()]).toMatchObject([
      { state: 'committed', leaseId: null },
    ]);
  });

  it('replays the recorded creation for the same body without creating a second organization', async () => {
    const first: CreateOrganizationKeyedOutput = await create.execute(form);
    clock.advance(10 * MINUTE);

    const replay: CreateOrganizationKeyedOutput = await create.execute(form);

    expect(replay).toEqual({ keyStatus: 'replayed', answer: first.answer });
    expect(store.tables.organizations.size).toBe(1);
    expect(
      store.tables.events.filter((event) => event.name === 'organization.created.v1'),
    ).toHaveLength(1);
  });

  it('replays a record even once the key is outside its retry window', async () => {
    await create.execute(form);
    clock.advance(2 * 60 * MINUTE);

    await expect(create.execute(form)).resolves.toMatchObject({ keyStatus: 'replayed' });
  });

  it('refuses another body under a recorded key, without recording it', async () => {
    await create.execute(form);

    const reused: CreateOrganizationKeyedOutput = await create.execute({
      ...form,
      name: 'Atelier Sud',
    });

    expect(reused).toEqual({
      keyStatus: 'refused',
      answer: { kind: 'refused', refusal: { reason: 'idempotency-key-reused' } },
    });
    expect(store.tables.organizations.size).toBe(1);
  });

  it('answers in progress while the reservation of the key is live, whatever the body', async () => {
    // The reservation of a creation of the key still running.
    store.tables.creationReplays.set(JSON.stringify([CAMILLE_ID, form.idempotencyKey]), {
      actorUserId: CAMILLE_ID,
      request: 'another',
      state: 'reserved',
      leaseId: 'lease-held',
      answer: null,
      expiresAt: new Date(Date.parse(NOW) + 30_000),
    });

    for (const body of [form, { ...form, name: 'Atelier Sud' }]) {
      await expect(create.execute(body)).resolves.toEqual({
        keyStatus: 'refused',
        answer: { kind: 'refused', refusal: { reason: 'idempotency-request-in-progress' } },
      });
    }
  });

  it('accepts a fresh key issued exactly one hour before or five minutes after the request', async () => {
    const hourAgo: CreateOrganizationKeyedOutput = await create.execute({
      ...form,
      idempotencyKey: keyAt(Date.parse(NOW) - 60 * MINUTE),
    });
    const ahead: CreateOrganizationKeyedOutput = await create.execute({
      ...form,
      name: 'Atelier Sud',
      idempotencyKey: keyAt(Date.parse(NOW) + 5 * MINUTE),
    });

    expect(hourAgo.keyStatus).toBe('recorded');
    expect(ahead.keyStatus).toBe('recorded');
  });

  it('refuses a fresh key outside its retry window, reserving nothing', async () => {
    for (const instant of [Date.parse(NOW) - 60 * MINUTE - 1, Date.parse(NOW) + 5 * MINUTE + 1]) {
      await expect(create.execute({ ...form, idempotencyKey: keyAt(instant) })).resolves.toEqual({
        keyStatus: 'refused',
        answer: { kind: 'refused', refusal: { reason: 'idempotency-key-expired' } },
      });
    }
    expect(store.tables.creationReplays.size).toBe(0);
    expect(store.tables.organizations.size).toBe(0);
  });

  it('refuses a key that is not a UUIDv7 before the lookup, as a thrown refusal', async () => {
    await expect(
      create.execute({ ...form, idempotencyKey: '0193b4f2-1c3a-4a3c-9e1f-4b5d6a7c8e90' }),
    ).rejects.toMatchObject({
      refusal: { reason: 'invalid-header', header: 'Idempotency-Key' },
    });
    expect(store.reservationLocks).toBe(0);
  });

  it('refuses a fresh key once the budget is full, while a recorded key still replays', async () => {
    create = new CreateOrganizationKeyed(store, clock, 1, NO_WAIT);
    await create.execute(form);

    const full: CreateOrganizationKeyedOutput = await create.execute({
      ...form,
      name: 'Atelier Sud',
      idempotencyKey: keyAt(Date.parse(NOW), 2),
    });

    expect(full).toEqual({
      keyStatus: 'refused',
      answer: {
        kind: 'refused',
        refusal: {
          reason: 'organization-keyed-creation-limit-reached',
          nextAvailableAt: new Date(Date.parse(NOW) + 30_000 + 24 * 60 * MINUTE),
        },
      },
    });
    await expect(create.execute(form)).resolves.toMatchObject({ keyStatus: 'replayed' });
    expect(store.tables.organizations.size).toBe(1);
  });

  it('records a taken address as the final answer of the key and replays it', async () => {
    await create.execute({ ...form, idempotencyKey: keyAt(Date.parse(NOW), 9) });
    const keyed: CreateOrganizationKeyedInput = {
      ...form,
      idempotencyKey: keyAt(Date.parse(NOW), 2),
    };

    const refused: CreateOrganizationKeyedOutput = await create.execute(keyed);
    const replayed: CreateOrganizationKeyedOutput = await create.execute(keyed);

    expect(refused).toEqual({
      keyStatus: 'refused',
      answer: { kind: 'refused', refusal: { reason: 'slug-taken', slug: 'atelier-nord' } },
    });
    expect(replayed).toEqual({ keyStatus: 'replayed', answer: refused.answer });
    expect(store.tables.organizations.size).toBe(1);
  });

  it('records an account the directory does not know yet as the final answer of the key', async () => {
    const unknown: CreateOrganizationKeyedInput = {
      ...form,
      actorUserId: '019a5f3c-0000-7000-8000-000000000099',
    };

    await expect(create.execute(unknown)).resolves.toEqual({
      keyStatus: 'refused',
      answer: { kind: 'refused', refusal: { reason: 'user-not-synchronized' } },
    });
    await expect(create.execute(unknown)).resolves.toMatchObject({ keyStatus: 'replayed' });
    expect(store.tables.organizations.size).toBe(0);
  });

  it('records a reserved address without running the creation', async () => {
    const reserved: CreateOrganizationKeyedInput = { ...form, slug: 'login' };

    await expect(create.execute(reserved)).resolves.toMatchObject({
      keyStatus: 'refused',
      answer: { kind: 'refused', refusal: { reason: 'slug-reserved' } },
    });
    await expect(create.execute(reserved)).resolves.toMatchObject({ keyStatus: 'replayed' });
  });

  it('records nothing and frees the key when the record cannot be written', async () => {
    store.failReplayRecords = true;

    await expect(create.execute(form)).rejects.toThrow('The replay record could not be written.');

    expect(store.tables.organizations.size).toBe(0);
    expect(store.tables.events).toEqual([]);
    expect(store.tables.creationReplays.size).toBe(0);
    store.failReplayRecords = false;
    await expect(create.execute(form)).resolves.toMatchObject({ keyStatus: 'recorded' });
  });

  it('fails without a status once the admission lock stays held', async () => {
    store.busyReservationLocks = 2;

    await expect(create.execute(form)).rejects.toBeInstanceOf(
      KeyedOrganizationCreationAdmissionBusyError,
    );
    expect(store.tables.creationReplays.size).toBe(0);
  });

  it('gives a delayed original the refusal its retry recorded', async () => {
    await create.execute({ ...form, idempotencyKey: keyAt(Date.parse(NOW), 9) });
    const keyed: CreateOrganizationKeyedInput = {
      ...form,
      idempotencyKey: keyAt(Date.parse(NOW), 2),
    };
    await create.execute(keyed);
    // The taken address is freed meanwhile: the original still gets the recorded refusal.
    store.tables.organizations.clear();
    clock.advance(3 * MINUTE);

    await expect(create.execute(keyed)).resolves.toMatchObject({
      keyStatus: 'replayed',
      answer: { kind: 'refused', refusal: { reason: 'slug-taken' } },
    });
  });

  it('answers in progress when the lease ends before the record is written, recording nothing', async () => {
    store.beforeComplete = (): void => {
      clock.advance(26_000);
    };

    await expect(create.execute(form)).resolves.toEqual({
      keyStatus: 'refused',
      answer: { kind: 'refused', refusal: { reason: 'idempotency-request-in-progress' } },
    });
    expect(store.tables.organizations.size).toBe(0);
    expect(store.tables.creationReplays.size).toBe(0);
  });

  it('throws its refusals as OrganizationRefusal only before the lookup', async () => {
    await expect(create.execute({ ...form, name: '   ' })).rejects.toBeInstanceOf(
      OrganizationRefusal,
    );
    expect(store.reservationLocks).toBe(0);
  });
});
