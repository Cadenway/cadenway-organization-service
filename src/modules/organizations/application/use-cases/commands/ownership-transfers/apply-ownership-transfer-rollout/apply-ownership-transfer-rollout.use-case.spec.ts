import { beforeEach, describe, expect, it } from 'vitest';

import { atelierNord, CAMILLE, INES } from '../../../organizations.scenario.fixture.js';
import type { AtelierNord } from '../../../organizations.scenario.fixture.js';
import { RequestOwnershipTransfer } from '../request-ownership-transfer/request-ownership-transfer.use-case.js';
import { ApplyOwnershipTransferRollout } from './apply-ownership-transfer-rollout.use-case.js';

describe('the rollout of the transfers of ownership', () => {
  let scenario: AtelierNord;
  let rollout: ApplyOwnershipTransferRollout;

  /** Camille asks Inès, as a replica with the routes on would have stored it. */
  async function pendingTransferId(): Promise<string> {
    const view = await new RequestOwnershipTransfer(scenario.store, scenario.clock).execute({
      actorUserId: CAMILLE.id,
      organizationId: scenario.organizationId,
      idempotencyKey: 'key-1',
      expectedVersion: null,
      memberId: scenario.memberIds.get(INES.id) ?? '',
    });
    scenario.store.tables.events = [];
    return view.id;
  }

  beforeEach(async () => {
    scenario = await atelierNord();
    rollout = new ApplyOwnershipTransferRollout(scenario.store);
  });

  it('closes every pending offer, silently, when the routes come back on', async () => {
    const transferId: string = await pendingTransferId();

    expect(await rollout.execute(true)).toBe(1);

    expect(scenario.store.tables.transfers.get(transferId)).toMatchObject({
      status: 'expired',
      version: 2,
    });
    expect(scenario.store.tables.events).toEqual([]);
    expect(scenario.store.tables.transfersEnabled).toBe(true);
  });

  it('keeps the offers of replicas that started with the routes on already', async () => {
    await rollout.execute(true);
    const transferId: string = await pendingTransferId();

    expect(await rollout.execute(true)).toBe(0);
    expect(scenario.store.tables.transfers.get(transferId)?.status).toBe('pending');
  });

  it('remembers the routes off, so the next one on closes the offers left', async () => {
    await rollout.execute(true);
    const transferId: string = await pendingTransferId();

    await rollout.execute(false);
    expect(scenario.store.tables.transfersEnabled).toBe(false);
    expect(scenario.store.tables.transfers.get(transferId)?.status).toBe('pending');
    await rollout.execute(true);
    expect(scenario.store.tables.transfers.get(transferId)?.status).toBe('expired');
  });
});
