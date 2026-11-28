import { beforeEach, describe, expect, it, vi } from 'vitest';

import { KeyedInvitationBatchAdmissionBusyError } from '../../../../models/invitations/keyed-invitation-batch-admission-busy.model.js';
import { atelierNord, CAMILLE, HUGO, INES } from '../../../organizations.scenario.fixture.js';
import type { AtelierNord } from '../../../organizations.scenario.fixture.js';
import type { InviteMembersInput } from './invite-members.input.js';
import type { InviteMembersOutput } from './invite-members.output.js';
import { InviteMembers } from './invite-members.use-case.js';

/** One hour, in milliseconds. */
const HOUR: number = 60 * 60_000;

/**
 * Addresses nobody was invited with yet.
 *
 * @param prefix - What tells this run of addresses from the others.
 * @param count - How many.
 * @returns The addresses.
 */
function newcomers(prefix: string, count: number): string[] {
  return Array.from(
    { length: count },
    (_: unknown, index: number) => `${prefix}.${String(index)}@exemple.fr`,
  );
}

describe('InviteMembers', () => {
  let scenario: AtelierNord;
  let invite: InviteMembers;

  beforeEach(async () => {
    scenario = await atelierNord();
    invite = new InviteMembers(scenario.store, scenario.clock);
  });

  it('answers each distinct address in its order, and sends the new invitations only', async () => {
    const first: InviteMembersOutput = await invite.execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails: ['marc.roux@ateliernord.fr', 'lucie@exemple.fr'],
      role: 'member',
    });
    const second: InviteMembersOutput = await invite.execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails: ['Lucie@Exemple.fr', 'hugo.dubois@ateliernord.fr', 'lucie@exemple.fr'],
      role: 'guest',
    });

    expect(first.invitations.map((outcome) => outcome.outcome)).toEqual(['invited', 'invited']);
    expect(second.invitations).toEqual([
      {
        email: 'lucie@exemple.fr',
        outcome: 'already-invited',
        invitationId: first.invitations[1]?.invitationId,
      },
      { email: 'hugo.dubois@ateliernord.fr', outcome: 'already-member', invitationId: null },
    ]);
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(2);
    expect(scenario.store.eventsNamed('invitation.issued.v1')[0]?.payload).toMatchObject({
      inviterUserId: INES.id,
      inviterName: 'Inès Robert',
      organizationName: 'Atelier Nord',
      memberCount: 3,
      email: 'marc.roux@ateliernord.fr',
    });
  });

  it('records one invitation email per address invited, none for the others', async () => {
    const before: number = scenario.store.tables.invitationEmails.length;

    const batch: InviteMembersOutput = await invite.execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails: ['marc.roux@ateliernord.fr', HUGO.email, 'lucie@exemple.fr'],
      role: 'member',
    });

    expect(batch.invitations.map((outcome) => outcome.outcome)).toEqual([
      'invited',
      'already-member',
      'invited',
    ]);
    expect(scenario.store.tables.invitationEmails).toHaveLength(before + 2);
    expect(scenario.store.tables.invitationEmails.slice(before)).toEqual([
      {
        organizationId: scenario.organizationId,
        invitationId: batch.invitations[0]?.invitationId,
        sentAt: scenario.clock.now(),
      },
      {
        organizationId: scenario.organizationId,
        invitationId: batch.invitations[2]?.invitationId,
        sentAt: scenario.clock.now(),
      },
    ]);
  });

  it('refuses a batch that needs more emails than remain as a whole, and writes nothing', async () => {
    const owner = { actorUserId: CAMILLE.id, organizationId: scenario.organizationId };
    await invite.execute({ ...owner, emails: newcomers('first', 50), role: 'member' });
    await invite.execute({ ...owner, emails: newcomers('second', 42), role: 'guest' });
    const invitations: number = scenario.store.tables.invitations.size;
    const emails: number = scenario.store.tables.invitationEmails.length;
    scenario.store.tables.events = [];

    await expect(
      invite.execute({
        ...owner,
        emails: [HUGO.email, 'first.0@exemple.fr', ...newcomers('third', 6)],
        role: 'member',
      }),
    ).rejects.toMatchObject({
      refusal: {
        reason: 'invitation-daily-limit-reached',
        remaining: 5,
        nextAvailableAt: new Date('2026-11-09T09:00:00Z'),
      },
    });
    expect(scenario.store.tables.invitations.size).toBe(invitations);
    expect(scenario.store.tables.invitationEmails).toHaveLength(emails);
    expect(scenario.store.tables.events).toEqual([]);

    const fits: InviteMembersOutput = await invite.execute({
      ...owner,
      emails: [HUGO.email, 'first.0@exemple.fr', ...newcomers('third', 5)],
      role: 'member',
    });
    expect(fits.invitations.filter((outcome) => outcome.outcome === 'invited')).toHaveLength(5);
    expect(scenario.store.tables.invitationEmails).toHaveLength(100);
  });

  it('never refuses a batch of members and pending invitations, which needs no email', async () => {
    const owner = { actorUserId: CAMILLE.id, organizationId: scenario.organizationId };
    await invite.execute({ ...owner, emails: newcomers('first', 50), role: 'member' });
    await invite.execute({ ...owner, emails: newcomers('second', 47), role: 'member' });

    const batch: InviteMembersOutput = await invite.execute({
      ...owner,
      emails: [HUGO.email, 'second.46@exemple.fr'],
      role: 'member',
    });

    expect(batch.invitations.map((outcome) => outcome.outcome)).toEqual([
      'already-member',
      'already-invited',
    ]);
  });

  it('grows the allowance again as each email leaves the 24 hours after its sending', async () => {
    const owner = { actorUserId: CAMILLE.id, organizationId: scenario.organizationId };
    scenario.clock.advance(HOUR);
    await invite.execute({ ...owner, emails: newcomers('first', 50), role: 'member' });
    scenario.clock.advance(HOUR);
    await invite.execute({ ...owner, emails: newcomers('second', 47), role: 'member' });

    await expect(
      invite.execute({ ...owner, emails: ['lucie@exemple.fr'], role: 'member' }),
    ).rejects.toMatchObject({
      refusal: { remaining: 0, nextAvailableAt: new Date('2026-11-09T09:00:00Z') },
    });

    scenario.clock.advance(22 * HOUR);
    const freed: InviteMembersOutput = await invite.execute({
      ...owner,
      emails: newcomers('third', 3),
      role: 'member',
    });
    expect(freed.invitations.map((outcome) => outcome.outcome)).toEqual([
      'invited',
      'invited',
      'invited',
    ]);
    expect(scenario.store.tables.invitationEmails).toHaveLength(100);
    await expect(
      invite.execute({ ...owner, emails: ['lucie@exemple.fr'], role: 'member' }),
    ).rejects.toMatchObject({
      refusal: { remaining: 0, nextAvailableAt: new Date('2026-11-09T10:00:00Z') },
    });
  });

  it('lets only the owner and the admins invite', async () => {
    await expect(
      invite.execute({
        actorUserId: HUGO.id,
        organizationId: scenario.organizationId,
        emails: ['lucie@exemple.fr'],
        role: 'member',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'role-forbidden' } });
    await expect(
      invite.execute({
        actorUserId: CAMILLE.id,
        organizationId: 'elsewhere',
        emails: ['lucie@exemple.fr'],
        role: 'member',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'organization-not-found' } });
    expect(scenario.store.tables.events).toEqual([]);
  });
});

describe('InviteMembers with an Idempotency-Key', () => {
  let scenario: AtelierNord;
  let invite: InviteMembers;

  beforeEach(async () => {
    scenario = await atelierNord();
    invite = new InviteMembers(scenario.store, scenario.clock);
  });

  /**
   * A keyed batch of Inès Robert, an admin of Atelier Nord.
   *
   * @param emails - The addresses.
   * @param overrides - What differs from the first batch.
   * @returns The input.
   */
  function keyed(
    emails: readonly string[],
    overrides: Partial<InviteMembersInput> = {},
  ): InviteMembersInput {
    return {
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails,
      role: 'member',
      idempotencyKey: 'members-page-7f3a',
      ...overrides,
    };
  }

  /**
   * Changes the role of an active member of Atelier Nord in the committed data.
   *
   * @param userId - The member.
   * @param role - The new role.
   */
  function demote(userId: string, role: 'member' | 'guest'): void {
    for (const [id, member] of scenario.store.tables.members) {
      if (member.userId === userId && member.removedAt === null) {
        scenario.store.tables.members.set(id, { ...member, role });
      }
    }
  }

  /**
   * A reservation of the key left by a batch that crashed after reserving it, its lease still live.
   *
   * @param emails - The addresses of that batch.
   * @returns The scoped key of the row and the reservation.
   */
  async function reservationLeftBy(emails: readonly string[]): Promise<readonly [string, unknown]> {
    scenario.store.failReplayRecords = true;
    const crashed: InviteMembers = new InviteMembers(scenario.store, scenario.clock);
    // The release of a crashed process never runs: keep the row the reservation wrote.
    const release = vi
      .spyOn(crashed as unknown as { release: () => Promise<void> }, 'release')
      .mockResolvedValue();
    await expect(crashed.execute(keyed(emails))).rejects.toThrow();
    scenario.store.failReplayRecords = false;
    expect(release).toHaveBeenCalledOnce();
    const [row] = [...scenario.store.tables.replays];
    if (row === undefined) throw new Error('No reservation was left.');
    expect(row[1]).toMatchObject({ state: 'reserved' });
    return row;
  }

  it('replays an equivalent batch without sending, emitting or charging the allowances again', async () => {
    const first: InviteMembersOutput = await invite.execute(
      keyed(['marc.roux@ateliernord.fr', 'lucie@exemple.fr']),
    );
    const emails: number = scenario.store.tables.invitationEmails.length;
    const senderEmails: number = scenario.store.tables.senderEmails.length;
    scenario.clock.advance(23 * HOUR);

    const replayed: InviteMembersOutput = await invite.execute(
      keyed([' Marc.Roux@AtelierNord.fr', 'lucie@exemple.fr', 'LUCIE@exemple.fr']),
    );

    expect(replayed).toEqual(first);
    expect(replayed.invitations.map((outcome) => outcome.outcome)).toEqual(['invited', 'invited']);
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(2);
    expect(scenario.store.tables.invitationEmails).toHaveLength(emails);
    expect(scenario.store.tables.senderEmails).toHaveLength(senderEmails);
  });

  it('refuses another batch under the same key, and writes nothing', async () => {
    await invite.execute(keyed(['marc.roux@ateliernord.fr', 'lucie@exemple.fr']));
    const invitations: number = scenario.store.tables.invitations.size;

    for (const other of [
      keyed(['lucie@exemple.fr', 'marc.roux@ateliernord.fr']),
      keyed(['marc.roux@ateliernord.fr', 'lucie@exemple.fr'], { role: 'guest' }),
      keyed(['marc.roux@ateliernord.fr']),
    ]) {
      await expect(invite.execute(other)).rejects.toMatchObject({
        refusal: { reason: 'idempotency-key-reused' },
      });
    }
    expect(scenario.store.tables.invitations.size).toBe(invitations);
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(2);
  });

  it('checks the authorization again before a replay, and answers as a fresh batch would', async () => {
    await invite.execute(keyed(['marc.roux@ateliernord.fr']));
    demote(INES.id, 'member');

    await expect(invite.execute(keyed(['marc.roux@ateliernord.fr']))).rejects.toMatchObject({
      refusal: { reason: 'role-forbidden' },
    });
    await expect(invite.execute(keyed(['lucie@exemple.fr']))).rejects.toMatchObject({
      refusal: { reason: 'role-forbidden' },
    });
    await expect(
      invite.execute(keyed(['marc.roux@ateliernord.fr'], { organizationId: 'elsewhere' })),
    ).rejects.toMatchObject({ refusal: { reason: 'organization-not-found' } });
  });

  it('runs the same key afresh for another user', async () => {
    const ines: InviteMembersOutput = await invite.execute(keyed(['marc.roux@ateliernord.fr']));

    const camille: InviteMembersOutput = await invite.execute(
      keyed(['lucie@exemple.fr'], { actorUserId: CAMILLE.id }),
    );

    expect(ines.invitations[0]?.outcome).toBe('invited');
    expect(camille.invitations).toEqual([
      expect.objectContaining({ email: 'lucie@exemple.fr', outcome: 'invited' }),
    ]);
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(2);
  });

  it('stores no refusal of the allowance, so the key runs once emails are available again', async () => {
    const owner = { actorUserId: CAMILLE.id, organizationId: scenario.organizationId };
    await invite.execute({ ...owner, emails: newcomers('first', 50), role: 'member' });
    await invite.execute({ ...owner, emails: newcomers('second', 47), role: 'member' });

    await expect(invite.execute(keyed(['lucie@exemple.fr']))).rejects.toMatchObject({
      refusal: { reason: 'invitation-daily-limit-reached' },
    });
    expect(scenario.store.tables.replays.size).toBe(0);

    scenario.clock.advance(24 * HOUR);
    const later: InviteMembersOutput = await invite.execute(keyed(['lucie@exemple.fr']));
    expect(later.invitations[0]?.outcome).toBe('invited');
  });

  it('answers request-in-progress while an equivalent batch holds the key', async () => {
    const [first, second] = await Promise.allSettled([
      invite.execute(keyed(['marc.roux@ateliernord.fr'])),
      invite.execute(keyed(['marc.roux@ateliernord.fr'])),
    ]);

    expect(first).toMatchObject({ status: 'fulfilled' });
    expect(second).toMatchObject({
      status: 'rejected',
      reason: { refusal: { reason: 'idempotency-request-in-progress' } },
    });
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(1);
    const replayed: InviteMembersOutput = await invite.execute(keyed(['marc.roux@ateliernord.fr']));
    expect(replayed.invitations[0]?.outcome).toBe('invited');
  });

  it('replays a committed batch to concurrent retries without making them wait or contend', async () => {
    const first: InviteMembersOutput = await invite.execute(keyed(['marc.roux@ateliernord.fr']));

    const retries = await Promise.allSettled([
      invite.execute(keyed(['marc.roux@ateliernord.fr'])),
      invite.execute(keyed(['MARC.ROUX@ateliernord.fr'])),
      invite.execute(keyed(['lucie@exemple.fr'])),
    ]);

    expect(retries).toMatchObject([
      { status: 'fulfilled', value: first },
      { status: 'fulfilled', value: first },
      { status: 'rejected', reason: { refusal: { reason: 'idempotency-key-reused' } } },
    ]);
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(1);
  });

  it('lets the first batch that reserves a key run, and refuses any other batch under it', async () => {
    const [first, second] = await Promise.allSettled([
      invite.execute(keyed(['marc.roux@ateliernord.fr'])),
      invite.execute(keyed(['lucie@exemple.fr'])),
    ]);

    expect(first).toMatchObject({ status: 'fulfilled' });
    expect(second).toMatchObject({
      status: 'rejected',
      reason: { refusal: { reason: 'idempotency-key-reused' } },
    });
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(1);
    expect(scenario.store.eventsNamed('invitation.issued.v1')[0]?.payload).toMatchObject({
      email: 'marc.roux@ateliernord.fr',
    });
  });

  it('takes over the reservation of a crashed batch once its lease runs out', async () => {
    const [claim, reservation] = await reservationLeftBy(['marc.roux@ateliernord.fr']);

    await expect(invite.execute(keyed(['marc.roux@ateliernord.fr']))).rejects.toMatchObject({
      refusal: { reason: 'idempotency-request-in-progress' },
    });
    await expect(invite.execute(keyed(['lucie@exemple.fr']))).rejects.toMatchObject({
      refusal: { reason: 'idempotency-key-reused' },
    });
    expect(scenario.store.tables.replays.get(claim)).toEqual(reservation);

    scenario.clock.advance(31_000);
    const taken: InviteMembersOutput = await invite.execute(keyed(['lucie@exemple.fr']));
    expect(taken.invitations[0]).toMatchObject({ email: 'lucie@exemple.fr', outcome: 'invited' });
    expect(scenario.store.tables.replays.get(claim)).toMatchObject({ state: 'committed' });
  });

  it('deletes the reservation of a refused batch, so the key runs again at once', async () => {
    const owner = { actorUserId: CAMILLE.id, organizationId: scenario.organizationId };
    await invite.execute({ ...owner, emails: newcomers('first', 50), role: 'member' });
    await invite.execute({ ...owner, emails: newcomers('second', 47), role: 'member' });

    await expect(invite.execute(keyed(['lucie@exemple.fr']))).rejects.toMatchObject({
      refusal: { reason: 'invitation-daily-limit-reached' },
    });
    expect(scenario.store.tables.replays.size).toBe(0);
    await expect(invite.execute(keyed(['hugo.martin@exemple.fr']))).rejects.toMatchObject({
      refusal: { reason: 'invitation-daily-limit-reached' },
    });
  });

  it('commits nothing when the replay record fails, and lets the key run again', async () => {
    const invitations: number = scenario.store.tables.invitations.size;
    scenario.store.failReplayRecords = true;

    await expect(invite.execute(keyed(['marc.roux@ateliernord.fr']))).rejects.toThrow(
      'The replay record could not be written.',
    );
    expect(scenario.store.tables.invitations.size).toBe(invitations);
    expect(scenario.store.tables.events).toEqual([]);
    expect(scenario.store.tables.replays.size).toBe(0);

    scenario.store.failReplayRecords = false;
    const retried: InviteMembersOutput = await invite.execute(keyed(['marc.roux@ateliernord.fr']));
    expect(retried.invitations[0]?.outcome).toBe('invited');
    expect(scenario.store.eventsNamed('invitation.issued.v1')).toHaveLength(1);
  });

  it('runs the key afresh once its 24 hours of replay are over', async () => {
    await invite.execute(keyed(['marc.roux@ateliernord.fr']));
    scenario.clock.advance(24 * HOUR);

    const fresh: InviteMembersOutput = await invite.execute(keyed(['marc.roux@ateliernord.fr']));

    expect(fresh.invitations[0]?.outcome).toBe('already-invited');
    expect(scenario.store.tables.replays.size).toBe(1);
  });
});

describe('InviteMembers within the replay record budget', () => {
  /** A budget of two keyed batches, so a third new key meets it. */
  const BUDGET: number = 2;

  let scenario: AtelierNord;
  let invite: InviteMembers;

  beforeEach(async () => {
    scenario = await atelierNord();
    invite = new InviteMembers(scenario.store, scenario.clock, BUDGET);
  });

  /**
   * A keyed batch of Inès Robert whose address is already a member, so it sends no email.
   *
   * @param key - The `Idempotency-Key`.
   * @param emails - The addresses.
   * @returns The input.
   */
  function keyed(
    key: string,
    emails: readonly string[] = ['hugo.dubois@ateliernord.fr'],
  ): InviteMembersInput {
    return {
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails,
      role: 'member',
      idempotencyKey: key,
    };
  }

  it('refuses a new key once the organization holds the budget, even for batches that send no email', async () => {
    await invite.execute(keyed('members-page-1'));
    scenario.clock.advance(HOUR);
    await invite.execute(keyed('members-page-2'));
    const replays: number = scenario.store.tables.replays.size;
    const events: number = scenario.store.tables.events.length;
    const invitations: number = scenario.store.tables.invitations.size;

    await expect(
      invite.execute(keyed('members-page-3', ['lucie@exemple.fr'])),
    ).rejects.toMatchObject({
      refusal: {
        reason: 'invitation-keyed-batch-limit-reached',
        // The oldest record, stored at 09:00, frees the place 24 hours later.
        nextAvailableAt: new Date('2026-11-09T09:00:00Z'),
      },
    });
    expect(scenario.store.tables.replays.size).toBe(replays);
    expect(scenario.store.tables.events).toHaveLength(events);
    expect(scenario.store.tables.invitations.size).toBe(invitations);
  });

  it('still replays and refuses a reused key when the budget is used up', async () => {
    const first: InviteMembersOutput = await invite.execute(keyed('members-page-1'));
    await invite.execute(keyed('members-page-2'));

    await expect(invite.execute(keyed('members-page-1'))).resolves.toEqual(first);
    await expect(
      invite.execute(keyed('members-page-1', ['lucie@exemple.fr'])),
    ).rejects.toMatchObject({ refusal: { reason: 'idempotency-key-reused' } });
  });

  it('counts a running batch until its lease runs out, a lease away when they alone fill it', async () => {
    scenario.store.failReplayRecords = true;
    const crashed: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET);
    // The release of a crashed process never runs: keep the rows the reservations wrote.
    vi.spyOn(crashed as unknown as { release: () => Promise<void> }, 'release').mockResolvedValue();
    await expect(crashed.execute(keyed('members-page-1'))).rejects.toThrow();
    await expect(crashed.execute(keyed('members-page-2'))).rejects.toThrow();
    scenario.store.failReplayRecords = false;

    await expect(invite.execute(keyed('members-page-3'))).rejects.toMatchObject({
      refusal: {
        reason: 'invitation-keyed-batch-limit-reached',
        nextAvailableAt: new Date(scenario.clock.now().getTime() + 30_000),
      },
    });

    scenario.clock.advance(31_000);
    const admitted: InviteMembersOutput = await invite.execute(keyed('members-page-3'));
    expect(admitted.invitations[0]?.outcome).toBe('already-member');
  });

  it('keeps counting a batch past its lease while it holds its key, and answers its key 409', async () => {
    await invite.execute(keyed('members-page-1'));
    scenario.store.failReplayRecords = true;
    const running: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET);
    vi.spyOn(running as unknown as { release: () => Promise<void> }, 'release').mockResolvedValue();
    await expect(running.execute(keyed('members-page-2'))).rejects.toThrow();
    scenario.store.failReplayRecords = false;
    for (const entry of scenario.store.tables.replays.values()) {
      if (entry.state === 'reserved' && entry.leaseId !== null) {
        scenario.store.heldLeases.add(entry.leaseId);
      }
    }
    scenario.clock.advance(31_000);
    const pauses: number[] = [];
    const paced: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET, {
      waitMs: 1_000,
      pause: (milliseconds: number): Promise<void> => {
        pauses.push(milliseconds);
        return Promise.resolve();
      },
      jitter: (): number => 0.5,
    });

    // Full only with the batch past its lease counted: the key tries again for the whole bounded
    // wait, then answers the budget refusal with the expiry of the record, 24 hours after 09:00.
    await expect(paced.execute(keyed('members-page-3'))).rejects.toMatchObject({
      refusal: {
        reason: 'invitation-keyed-batch-limit-reached',
        nextAvailableAt: new Date('2026-11-09T09:00:00Z'),
      },
    });
    expect(pauses.length).toBeGreaterThan(3);
    await expect(paced.execute(keyed('members-page-2'))).rejects.toMatchObject({
      refusal: { reason: 'idempotency-request-in-progress' },
    });

    // The batch ends without storing its record during the wait: the next attempt reclaims its
    // reservation and admits the key.
    pauses.length = 0;
    const ending: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET, {
      waitMs: 1_000,
      pause: (milliseconds: number): Promise<void> => {
        pauses.push(milliseconds);
        scenario.store.heldLeases.clear();
        return Promise.resolve();
      },
      jitter: (): number => 0.5,
    });
    const admitted: InviteMembersOutput = await ending.execute(keyed('members-page-3'));
    expect(admitted.invitations[0]?.outcome).toBe('already-member');
    expect(pauses).toHaveLength(1);
  });

  it('answers the budget refusal at once when the budget is full without unverified reservations', async () => {
    const pauses: number[] = [];
    const paced: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET, {
      waitMs: 1_000,
      pause: (milliseconds: number): Promise<void> => {
        pauses.push(milliseconds);
        return Promise.resolve();
      },
      jitter: (): number => 0.5,
    });
    await paced.execute(keyed('members-page-1'));
    await paced.execute(keyed('members-page-2'));

    await expect(paced.execute(keyed('members-page-3'))).rejects.toMatchObject({
      refusal: { reason: 'invitation-keyed-batch-limit-reached' },
    });
    expect(pauses).toEqual([]);
  });

  it('tries the admission lock again outside its transaction, then fails within the bound', async () => {
    const pauses: number[] = [];
    const paced: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET, {
      waitMs: 1_000,
      pause: (milliseconds: number): Promise<void> => {
        pauses.push(milliseconds);
        return Promise.resolve();
      },
      jitter: (): number => 0.5,
    });

    // Another admission holds the lock twice, then lets it go.
    scenario.store.busyReservationLocks = 2;
    const admitted: InviteMembersOutput = await paced.execute(keyed('members-page-1'));
    expect(admitted.invitations[0]?.outcome).toBe('already-member');
    expect(pauses).toHaveLength(2);

    // It stays held: the request gives up once the planned pauses would pass the bound.
    pauses.length = 0;
    scenario.store.busyReservationLocks = 1_000;
    const replays: number = scenario.store.tables.replays.size;
    await expect(paced.execute(keyed('members-page-2'))).rejects.toBeInstanceOf(
      KeyedInvitationBatchAdmissionBusyError,
    );
    expect(pauses.reduce((total: number, pause: number) => total + pause, 0)).toBeLessThanOrEqual(
      1_000,
    );
    expect(pauses.length).toBeGreaterThan(3);
    expect(scenario.store.tables.replays.size).toBe(replays);
  });

  it('answers a key that has a row at once while the admission lock is taken', async () => {
    const pauses: number[] = [];
    const paced: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET, {
      waitMs: 1_000,
      pause: (milliseconds: number): Promise<void> => {
        pauses.push(milliseconds);
        return Promise.resolve();
      },
      jitter: (): number => 0.5,
    });
    const first: InviteMembersOutput = await paced.execute(keyed('members-page-1'));
    // A batch of another key that crashed, past its lease but still held by its batch.
    scenario.store.failReplayRecords = true;
    const running: InviteMembers = new InviteMembers(scenario.store, scenario.clock, BUDGET);
    vi.spyOn(running as unknown as { release: () => Promise<void> }, 'release').mockResolvedValue();
    await expect(running.execute(keyed('members-page-2'))).rejects.toThrow();
    scenario.store.failReplayRecords = false;
    for (const entry of scenario.store.tables.replays.values()) {
      if (entry.state === 'reserved' && entry.leaseId !== null) {
        scenario.store.heldLeases.add(entry.leaseId);
      }
    }
    scenario.clock.advance(31_000);
    scenario.store.busyReservationLocks = 1_000;

    await expect(paced.execute(keyed('members-page-2'))).rejects.toMatchObject({
      refusal: { reason: 'idempotency-request-in-progress' },
    });
    await expect(paced.execute(keyed('members-page-1'))).resolves.toEqual(first);
    expect(pauses).toEqual([]);

    // Its batch is gone: the abandoned reservation decides nothing, the key waits for the lock.
    scenario.store.heldLeases.clear();
    await expect(paced.execute(keyed('members-page-2'))).rejects.toBeInstanceOf(
      KeyedInvitationBatchAdmissionBusyError,
    );
    expect(pauses.length).toBeGreaterThan(3);
  });

  it('frees the place of a stored outcome once its 24 hours are over', async () => {
    await invite.execute(keyed('members-page-1'));
    await invite.execute(keyed('members-page-2'));
    scenario.clock.advance(24 * HOUR);

    const admitted: InviteMembersOutput = await invite.execute(keyed('members-page-3'));

    expect(admitted.invitations[0]?.outcome).toBe('already-member');
  });

  it('never counts nor refuses a batch without a key', async () => {
    await invite.execute(keyed('members-page-1'));
    await invite.execute(keyed('members-page-2'));
    const locks: number = scenario.store.reservationLocks;

    const unkeyed: InviteMembersOutput = await invite.execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      emails: ['lucie@exemple.fr'],
      role: 'member',
    });

    expect(unkeyed.invitations[0]?.outcome).toBe('invited');
    expect(scenario.store.reservationLocks).toBe(locks);
    expect(scenario.store.tables.replays.size).toBe(2);
  });
});

describe('InviteMembers without the replay record budget', () => {
  it('admits every new key without the budget lock while the budget is not enforced', async () => {
    const scenario: AtelierNord = await atelierNord();
    const invite: InviteMembers = new InviteMembers(scenario.store, scenario.clock, null);
    // Even an admission said to hold the lock changes nothing: it is never asked for.
    scenario.store.busyReservationLocks = 1_000;

    for (let index = 0; index < 5; index += 1) {
      const admitted: InviteMembersOutput = await invite.execute({
        actorUserId: INES.id,
        organizationId: scenario.organizationId,
        emails: ['hugo.dubois@ateliernord.fr'],
        role: 'member',
        idempotencyKey: `members-page-${String(index)}`,
      });
      expect(admitted.invitations[0]?.outcome).toBe('already-member');
    }

    expect(scenario.store.reservationLocks).toBe(0);
    expect(scenario.store.tables.replays.size).toBe(5);
  });
});
