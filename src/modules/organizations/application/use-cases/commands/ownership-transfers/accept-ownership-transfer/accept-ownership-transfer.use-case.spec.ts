import { beforeEach, describe, expect, it } from 'vitest';

import type { OwnershipTransferView } from '../../../../projections/ownership-transfers/ownership-transfer-view.projection.js';
import { ChangeMemberRole } from '../../members/change-member-role/change-member-role.use-case.js';
import { RemoveMember } from '../../members/remove-member/remove-member.use-case.js';
import {
  atelierNord,
  CAMILLE,
  HUGO,
  INES,
  NADIA,
} from '../../../organizations.scenario.fixture.js';
import type { AtelierNord } from '../../../organizations.scenario.fixture.js';
import { CancelOwnershipTransfer } from '../cancel-ownership-transfer/cancel-ownership-transfer.use-case.js';
import { DeclineOwnershipTransfer } from '../decline-ownership-transfer/decline-ownership-transfer.use-case.js';
import { RequestOwnershipTransfer } from '../request-ownership-transfer/request-ownership-transfer.use-case.js';
import { GetOwnershipTransfer } from '../../../queries/ownership-transfers/get-ownership-transfer/get-ownership-transfer.use-case.js';
import { AcceptOwnershipTransfer } from './accept-ownership-transfer.use-case.js';

describe('the transfer of ownership', () => {
  let scenario: AtelierNord;
  let request: RequestOwnershipTransfer;
  let accept: AcceptOwnershipTransfer;

  /** Camille asks a member, with a key. */
  async function ask(memberUserId: string, key: string): Promise<OwnershipTransferView> {
    return request.execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      idempotencyKey: key,
      expectedVersion: null,
      memberId: scenario.memberIds.get(memberUserId) ?? '',
    });
  }

  beforeEach(async () => {
    scenario = await atelierNord();
    request = new RequestOwnershipTransfer(scenario.store, scenario.clock);
    accept = new AcceptOwnershipTransfer(scenario.store, scenario.clock);
  });

  it('asks Inès with its event and audit entry, and replays it to the same key', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');

    expect(transfer).toMatchObject({
      status: 'pending',
      from: { userId: CAMILLE.id, name: 'Camille Martin' },
      to: { userId: INES.id, name: 'Inès Robert' },
      expiresAt: '2026-11-15T09:00:00.000Z',
      answeredAt: null,
    });
    expect(scenario.store.eventsNamed('organization.ownership-transfer-requested.v1')).toEqual([
      {
        name: 'organization.ownership-transfer-requested.v1',
        payload: expect.objectContaining({
          requesterName: 'Camille Martin',
          recipientRole: 'admin',
          organizationName: 'Atelier Nord',
        }) as unknown,
      },
    ]);
    expect(await ask(INES.id, 'key-1')).toEqual(transfer);
    expect(scenario.store.tables.events).toHaveLength(1);
    await expect(ask(HUGO.id, 'key-1')).rejects.toMatchObject({
      refusal: { reason: 'idempotency-key-reused' },
    });
  });

  it('replaces a pending transfer, and answers its replay as superseded', async () => {
    const first: OwnershipTransferView = await ask(INES.id, 'key-1');
    await ask(HUGO.id, 'key-2');

    expect(
      scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1')[0]?.payload,
    ).toMatchObject({ id: first.id, status: 'cancelled', reason: 'replaced' });
    await expect(ask(INES.id, 'key-1')).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-replay-superseded', transferId: first.id },
    });
  });

  it('refuses a guest, the owner, a member that is not one and anyone but the owner', async () => {
    await expect(ask(NADIA.id, 'key-1')).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-recipient-ineligible', role: 'guest' },
    });
    await expect(ask(CAMILLE.id, 'key-2')).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-recipient-ineligible', role: 'owner' },
    });
    await expect(ask('nobody', 'key-3')).rejects.toMatchObject({
      refusal: { reason: 'member-not-found' },
    });
    await expect(
      request.execute({
        actorUserId: INES.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'key-4',
        expectedVersion: null,
        memberId: scenario.memberIds.get(HUGO.id) ?? '',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'role-forbidden' } });
    await expect(
      request.execute({
        actorUserId: CAMILLE.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'key-5',
        expectedVersion: [99],
        memberId: scenario.memberIds.get(HUGO.id) ?? '',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'version-mismatch', version: 1 } });
  });

  it('judges the headers after the owner authorization, the version after the replay', async () => {
    const malformed = {
      organizationId: scenario.organizationId,
      idempotencyKey: { issue: 'invalid_type' },
      expectedVersion: null,
      memberId: scenario.memberIds.get(HUGO.id) ?? '',
    };

    await expect(request.execute({ ...malformed, actorUserId: INES.id })).rejects.toMatchObject({
      refusal: { reason: 'role-forbidden' },
    });
    await expect(request.execute({ ...malformed, actorUserId: CAMILLE.id })).rejects.toMatchObject({
      refusal: { reason: 'invalid-header', header: 'Idempotency-Key', code: 'invalid_type' },
    });
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    await expect(
      request.execute({
        actorUserId: CAMILLE.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'key-1',
        expectedVersion: 'malformed',
        memberId: scenario.memberIds.get(INES.id) ?? '',
      }),
    ).resolves.toEqual(transfer);
    await expect(
      request.execute({
        actorUserId: CAMILLE.id,
        organizationId: scenario.organizationId,
        idempotencyKey: 'key-2',
        expectedVersion: 'malformed',
        memberId: scenario.memberIds.get(INES.id) ?? '',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'invalid-header', header: 'If-Match' } });
  });

  it('reads the transfer and the role of its owner in one snapshot', async () => {
    await ask(INES.id, 'key-1');
    scenario.store.requestOptions.length = 0;

    await new GetOwnershipTransfer(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
    });

    expect(scenario.store.requestOptions).toEqual([
      { readOnly: true, isolationLevel: 'repeatable read' },
    ]);
  });

  it('makes Inès the owner and Camille an admin, with one event and no role change', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    scenario.store.tables.events = [];

    const accepted: OwnershipTransferView = await accept.execute({
      actorUserId: INES.id,
      userId: INES.id,
      transferId: transfer.id,
    });

    expect(accepted).toMatchObject({ status: 'accepted', answeredAt: '2026-11-08T09:00:00.000Z' });
    expect(scenario.store.tables.events.map(({ name }) => name)).toEqual([
      'organization.ownership-transferred.v1',
    ]);
    expect(scenario.store.tables.events[0]?.payload).toMatchObject({
      version: 2,
      newOwner: { userId: INES.id, role: 'owner', previousRole: 'admin', version: 2 },
      previousOwner: { userId: CAMILLE.id, role: 'admin', version: 2 },
    });
    expect(scenario.store.tables.organizations.get(scenario.organizationId)).toMatchObject({
      ownerUserId: INES.id,
      version: 2,
    });
    expect(scenario.store.tables.audit.at(-1)).toMatchObject({
      action: 'organization.ownership-transferred',
      details: { previousOwnerUserId: CAMILLE.id },
    });
    await expect(
      accept.execute({ actorUserId: INES.id, userId: INES.id, transferId: transfer.id }),
    ).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-not-pending', status: 'accepted' },
    });
  });

  it('cancels a transfer whose recipient changed without it being followed', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    const memberId: string = scenario.memberIds.get(INES.id) ?? '';
    const stored = scenario.store.tables.members.get(memberId);
    if (stored === undefined) throw new Error('The member fixture is missing.');
    // A guest and back, as a release without transfers would leave it.
    scenario.store.tables.members.set(memberId, { ...stored, version: stored.version + 2 });
    scenario.store.tables.events = [];

    await expect(
      accept.execute({ actorUserId: INES.id, userId: INES.id, transferId: transfer.id }),
    ).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-not-pending', status: 'cancelled' },
    });
    expect(scenario.store.tables.transfers.get(transfer.id)).toMatchObject({
      status: 'cancelled',
      reason: 'recipient-ineligible',
    });
    expect(scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1')).toEqual([
      {
        name: 'organization.ownership-transfer-cancelled.v1',
        payload: expect.objectContaining({
          actor: { type: 'system', id: 'organization-service' },
        }) as unknown,
      },
    ]);
    expect(scenario.store.tables.members.get(memberId)?.role).toBe('admin');
  });

  it('never revives an offer whose recipient changed out of band, then was promoted', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    const memberId: string = scenario.memberIds.get(INES.id) ?? '';
    const stored = scenario.store.tables.members.get(memberId);
    if (stored === undefined) throw new Error('The member fixture is missing.');
    // A release without transfers made Inès a guest without cancelling the offer.
    scenario.store.tables.members.set(memberId, {
      ...stored,
      role: 'guest',
      version: stored.version + 1,
    });

    await new ChangeMemberRole(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      memberId,
      role: 'admin',
      expectedVersion: null,
    });

    expect(scenario.store.tables.transfers.get(transfer.id)).toMatchObject({
      status: 'cancelled',
      reason: 'recipient-ineligible',
    });
    await expect(
      accept.execute({ actorUserId: INES.id, userId: INES.id, transferId: transfer.id }),
    ).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-not-pending', status: 'cancelled' },
    });
  });

  it('follows a change of the recipient between admin and member, then accepts', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    await new ChangeMemberRole(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      memberId: scenario.memberIds.get(INES.id) ?? '',
      role: 'member',
      expectedVersion: null,
    });

    await expect(
      accept.execute({ actorUserId: INES.id, userId: INES.id, transferId: transfer.id }),
    ).resolves.toMatchObject({ status: 'accepted' });
  });

  it('refuses another account, an expired transfer and a reserved account', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');

    await expect(
      accept.execute({ actorUserId: HUGO.id, userId: HUGO.id, transferId: transfer.id }),
    ).rejects.toMatchObject({ refusal: { reason: 'ownership-transfer-not-found' } });
    await expect(
      accept.execute({ actorUserId: HUGO.id, userId: INES.id, transferId: transfer.id }),
    ).rejects.toMatchObject({ refusal: { reason: 'user-not-found' } });
    scenario.store.tables.deletionAttempts.set(INES.id, 'attempt');
    await expect(
      accept.execute({ actorUserId: INES.id, userId: INES.id, transferId: transfer.id }),
    ).rejects.toMatchObject({ refusal: { reason: 'ownership-transfer-not-found' } });
    scenario.store.tables.deletionAttempts.delete(INES.id);
    scenario.clock.advance(7 * 86_400_000);
    scenario.store.tables.events = [];
    await expect(
      new DeclineOwnershipTransfer(scenario.store, scenario.clock).execute({
        actorUserId: INES.id,
        userId: INES.id,
        transferId: transfer.id,
      }),
    ).rejects.toMatchObject({
      refusal: { reason: 'ownership-transfer-not-pending', status: 'expired' },
    });
    await new CancelOwnershipTransfer(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
    });
    expect(scenario.store.tables.events).toEqual([]);
  });

  it('cancels the transfer of a recipient who becomes a guest or is removed', async () => {
    const toInes: OwnershipTransferView = await ask(INES.id, 'key-1');
    await new ChangeMemberRole(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      memberId: scenario.memberIds.get(INES.id) ?? '',
      role: 'guest',
      expectedVersion: null,
    });

    expect(
      scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1').at(-1)?.payload,
    ).toMatchObject({
      id: toInes.id,
      reason: 'recipient-ineligible',
      actor: { type: 'user', id: CAMILLE.id },
    });

    const toHugo: OwnershipTransferView = await ask(HUGO.id, 'key-2');
    await new RemoveMember(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      memberId: scenario.memberIds.get(HUGO.id) ?? '',
    });
    expect(
      scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1').at(-1)?.payload,
    ).toMatchObject({ id: toHugo.id, reason: 'recipient-ineligible' });
    expect(scenario.store.tables.audit.at(-1)).toMatchObject({
      action: 'ownership-transfer.cancelled',
      details: { reason: 'recipient-ineligible' },
    });
  });

  it('declines with its event, and cancels by the owner once', async () => {
    const transfer: OwnershipTransferView = await ask(INES.id, 'key-1');
    await new DeclineOwnershipTransfer(scenario.store, scenario.clock).execute({
      actorUserId: INES.id,
      userId: INES.id,
      transferId: transfer.id,
    });

    expect(
      scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1').at(-1)?.payload,
    ).toMatchObject({ status: 'declined', actor: { type: 'user', id: INES.id } });

    await ask(HUGO.id, 'key-2');
    const cancel = new CancelOwnershipTransfer(scenario.store, scenario.clock);
    await cancel.execute({ actorUserId: CAMILLE.id, organizationId: scenario.organizationId });
    await cancel.execute({ actorUserId: CAMILLE.id, organizationId: scenario.organizationId });
    expect(scenario.store.eventsNamed('organization.ownership-transfer-cancelled.v1')).toHaveLength(
      2,
    );
    await expect(
      cancel.execute({ actorUserId: INES.id, organizationId: scenario.organizationId }),
    ).rejects.toMatchObject({ refusal: { reason: 'role-forbidden' } });
  });
});
