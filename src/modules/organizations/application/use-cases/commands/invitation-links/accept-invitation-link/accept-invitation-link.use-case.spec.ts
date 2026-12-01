import { beforeEach, describe, expect, it } from 'vitest';

import type { IssuedInvitationLinkToken } from '../../../../models/invitation-links/issued-invitation-link-token.model.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { InvitationLinkView } from '../../../../projections/invitation-links/invitation-link-view.projection.js';
import { atelierNord, CAMILLE, HUGO, INES } from '../../../organizations.scenario.fixture.js';
import type { AtelierNord } from '../../../organizations.scenario.fixture.js';
import { GetInvitationLink } from '../../../queries/invitation-links/get-invitation-link/get-invitation-link.use-case.js';
import { InspectInvitationLink } from '../../../queries/invitation-links/inspect-invitation-link/inspect-invitation-link.use-case.js';
import { CreateInvitationLink } from '../create-invitation-link/create-invitation-link.use-case.js';
import { DisableInvitationLink } from '../disable-invitation-link/disable-invitation-link.use-case.js';
import { RegenerateInvitationLink } from '../regenerate-invitation-link/regenerate-invitation-link.use-case.js';
import { AcceptInvitationLink } from './accept-invitation-link.use-case.js';

/** Marc Roux, who joins Atelier Nord with its link. */
const MARC = { id: '019a5f3c-c0b1-7c2d-9e3f-5a6b7c8d9e34', email: 'marc.roux@ateliernord.fr' };

/** Léa Petit, at another domain. */
const LEA = { id: '019a5f3c-c4d5-7e6f-8a7b-9c0d1e2f3a45', email: 'lea@lumen.coop' };

/** Reversible fake secrets: the digest and the sealing are readable, the tokens numbered. */
class FakeSecrets implements InvitationLinkSecrets {
  // #region Properties
  /** Tokens issued so far. */
  private issued: number = 0;
  // #endregion

  // #region Methods
  /** A numbered token. */
  public issue(): IssuedInvitationLinkToken {
    this.issued += 1;
    const token: string = `AtelierNordLinkToken${String(this.issued).padStart(6, '0')}`;
    return { token, digest: this.digestOf(token), sealedToken: this.seal(token) };
  }

  /** A readable digest. */
  public digestOf(token: string): string {
    return `digest:${token}`;
  }

  /** A readable seal. */
  public seal(text: string): string {
    return `sealed:${text}`;
  }

  /** Opens a readable seal; anything else was sealed with a retired key. */
  public open(sealed: string): string | null {
    return sealed.startsWith('sealed:') ? sealed.slice('sealed:'.length) : null;
  }
  // #endregion
}

describe('the invitation link', () => {
  let scenario: AtelierNord;
  let secrets: FakeSecrets;
  let create: CreateInvitationLink;
  let regenerate: RegenerateInvitationLink;
  let accept: AcceptInvitationLink;

  /** Creates the link of the mockup as Camille, with a key. */
  async function createLink(key: string, domain: string | null = 'ateliernord.fr') {
    return create.execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      idempotencyKey: key,
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: domain,
    });
  }

  beforeEach(async () => {
    scenario = await atelierNord();
    scenario.store.withAccount(MARC.id, 'Marc Roux', MARC.email);
    scenario.store.withAccount(LEA.id, 'Léa Petit', LEA.email);
    secrets = new FakeSecrets();
    create = new CreateInvitationLink(scenario.store, scenario.clock, secrets);
    regenerate = new RegenerateInvitationLink(scenario.store, scenario.clock, secrets);
    accept = new AcceptInvitationLink(scenario.store, scenario.clock, secrets, scenario.store);
  });

  it('creates the link with its token, records it by id and replays it to the same key', async () => {
    const link: InvitationLinkView = await createLink('9b2c4f1e-key');

    expect(link).toMatchObject({
      token: 'AtelierNordLinkToken000001',
      role: 'member',
      validityDays: 7,
      allowedEmailDomain: 'ateliernord.fr',
      status: 'active',
      createdBy: { userId: CAMILLE.id, name: 'Camille Martin' },
      createdAt: '2026-11-08T09:00:00.000Z',
      expiresAt: '2026-11-15T09:00:00.000Z',
    });
    expect(scenario.store.tables.audit).toEqual([
      expect.objectContaining({
        action: 'invitation-link.created',
        target: { type: 'invitation-link', id: link.id },
        details: { role: 'member', validityDays: 7, allowedEmailDomain: 'ateliernord.fr' },
      }),
    ]);
    expect(JSON.stringify(scenario.store.tables.audit)).not.toContain(link.token);
    expect(await createLink('9b2c4f1e-key')).toEqual(link);
    expect(scenario.store.tables.audit).toHaveLength(1);
    expect(scenario.store.tables.events).toEqual([]);
  });

  it('answers a replay whose link was replaced as superseded, and another body as key reuse', async () => {
    const first: InvitationLinkView = await createLink('first-key');
    await regenerate.execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
      idempotencyKey: 'regenerate-key',
    });

    await expect(createLink('first-key')).rejects.toMatchObject({
      refusal: { reason: 'invitation-link-replay-superseded', invitationLinkId: first.id },
    });
    await expect(createLink('regenerate-key', null)).resolves.toMatchObject({
      allowedEmailDomain: null,
    });
    await expect(createLink('first-key', null)).rejects.toMatchObject({
      refusal: { reason: 'idempotency-key-reused' },
    });
  });

  it('refuses the link to a member and a regeneration without a link', async () => {
    await expect(
      create.execute({
        actorUserId: HUGO.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'hugo-key',
        role: 'member',
        validityDays: 7,
        allowedEmailDomain: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'role-forbidden' } });
    await expect(
      regenerate.execute({
        actorUserId: CAMILLE.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'regenerate-key',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
  });

  it('joins with the link once, naming the link in the event and nothing for a member', async () => {
    const link: InvitationLinkView = await createLink('key');
    scenario.store.tables.audit = [];

    const joined = await accept.execute({
      actorUserId: MARC.id,
      userId: MARC.id,
      token: link.token,
    });

    expect(joined).toMatchObject({ name: 'Atelier Nord', role: 'member', memberCount: 4 });
    expect(scenario.store.eventsNamed('member.joined.v1')).toEqual([
      {
        name: 'member.joined.v1',
        payload: expect.objectContaining({
          userId: MARC.id,
          role: 'member',
          invitationId: null,
          invitationLinkId: link.id,
        }) as unknown,
      },
    ]);
    expect(scenario.store.tables.audit).toEqual([
      expect.objectContaining({ action: 'member.joined', details: { role: 'member' } }),
    ]);
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: MARC.id, token: link.token }),
    ).resolves.toMatchObject({ role: 'member', memberCount: 4 });
    expect(scenario.store.eventsNamed('member.joined.v1')).toHaveLength(1);
  });

  it('refuses another domain, an expired link, a replaced token and a reserved account', async () => {
    const link: InvitationLinkView = await createLink('key');

    await expect(
      accept.execute({ actorUserId: LEA.id, userId: LEA.id, token: link.token }),
    ).rejects.toMatchObject({
      refusal: {
        reason: 'invitation-link-email-domain-mismatch',
        allowedEmailDomain: 'ateliernord.fr',
      },
    });
    scenario.store.tables.deletionAttempts.set(MARC.id, 'attempt');
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: MARC.id, token: link.token }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
    scenario.store.tables.deletionAttempts.delete(MARC.id);
    scenario.clock.advance(7 * 86_400_000);
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: MARC.id, token: link.token }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-expired' } });
    await expect(
      new InspectInvitationLink(scenario.store, scenario.clock, secrets).execute(link.token),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-expired' } });
    await regenerate.execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      idempotencyKey: 'regenerate',
    });
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: MARC.id, token: link.token }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: MARC.id, token: 'short' }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
    await expect(
      accept.execute({ actorUserId: MARC.id, userId: LEA.id, token: link.token }),
    ).rejects.toMatchObject({ refusal: { reason: 'user-not-found' } });
  });

  it('treats a link and a replay sealed with a retired key as gone', async () => {
    const link: InvitationLinkView = await createLink('key');
    for (const [key, row] of scenario.store.tables.links) {
      scenario.store.tables.links.set(key, { ...row, sealedToken: 'retired-key' });
    }
    for (const [key, record] of scenario.store.tables.requestReplays) {
      scenario.store.tables.requestReplays.set(key, { ...record, response: 'retired-key' });
    }

    await expect(
      new GetInvitationLink(scenario.store, scenario.clock, secrets).execute({
        actorUserId: INES.id,
        organizationId: scenario.organizationId,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
    await expect(createLink('key')).rejects.toMatchObject({
      refusal: { reason: 'invitation-link-replay-superseded', invitationLinkId: link.id },
    });
  });

  it('answers a non-member reading or regenerating the link as a missing link', async () => {
    await createLink('key');
    const outsider = '019a5f3c-dddd-7ddd-8ddd-dddddddddddd';

    await expect(
      new GetInvitationLink(scenario.store, scenario.clock, secrets).execute({
        actorUserId: outsider,
        organizationId: scenario.organizationId,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
    await expect(
      regenerate.execute({
        actorUserId: outsider,
        organizationId: scenario.organizationId,
        idempotencyKey: 'outsider-key',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
  });

  it('refuses fresh rotations beyond the hourly allowance, never a replay', async () => {
    await createLink('key');
    scenario.store.recentReplayWrites = {
      count: 60,
      oldest: new Date('2026-11-08T08:30:00Z'),
    };

    await expect(createLink('key')).resolves.toMatchObject({ role: 'member' });
    await expect(createLink('other-key')).rejects.toMatchObject({
      refusal: {
        reason: 'keyed-write-rate-limited',
        nextAvailableAt: new Date('2026-11-08T09:30:00Z'),
      },
    });
  });

  it('reads the link and the role of the actor in one snapshot', async () => {
    await createLink('key');
    scenario.store.requestOptions.length = 0;

    await new GetInvitationLink(scenario.store, scenario.clock, secrets).execute({
      actorUserId: INES.id,
      organizationId: scenario.organizationId,
    });

    expect(scenario.store.requestOptions).toEqual([
      { readOnly: true, isolationLevel: 'repeatable read' },
    ]);
  });

  it('stops the token once disabled, recording the disabling once', async () => {
    const link: InvitationLinkView = await createLink('key');
    const disable = new DisableInvitationLink(scenario.store);
    scenario.store.tables.audit = [];

    await disable.execute({ actorUserId: INES.id, organizationId: scenario.organizationId });
    await disable.execute({ actorUserId: INES.id, organizationId: scenario.organizationId });

    expect(scenario.store.tables.audit).toEqual([
      expect.objectContaining({
        action: 'invitation-link.disabled',
        target: { type: 'invitation-link', id: link.id },
      }),
    ]);
    await expect(
      new InspectInvitationLink(scenario.store, scenario.clock, secrets).execute(link.token),
    ).rejects.toMatchObject({ refusal: { reason: 'invitation-link-not-found' } });
  });

  it('refuses a join beyond the seat limit when seat admission is on', async () => {
    const link: InvitationLinkView = await createLink('key', null);
    const member = scenario.store.tables.members.get(scenario.memberIds.get(HUGO.id) ?? '');
    if (member === undefined) throw new Error('The member fixture is missing.');
    for (const id of ['extra-one', 'extra-two']) {
      scenario.store.tables.members.set(id, { ...member, id, userId: id });
    }
    const admitted = new AcceptInvitationLink(
      scenario.store,
      scenario.clock,
      secrets,
      scenario.store,
      true,
    );

    await expect(
      admitted.execute({ actorUserId: MARC.id, userId: MARC.id, token: link.token }),
    ).rejects.toMatchObject({ refusal: { reason: 'seat-quota-exceeded' } });
    expect(scenario.store.eventsNamed('member.joined.v1')).toEqual([]);
  });
});
