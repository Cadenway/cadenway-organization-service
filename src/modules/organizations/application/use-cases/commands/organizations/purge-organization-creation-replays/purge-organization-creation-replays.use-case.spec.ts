import { describe, expect, it } from 'vitest';

import { OrganizationCreationReplayPurgeCutShortError } from '../../../../models/organizations/organization-creation-replay-purge-cut-short.model.js';
import type { OrganizationCreationReplayPurgeWindow } from '../../../../models/organizations/organization-creation-replay-purge-window.model.js';
import type { ExpiredOrganizationCreationReplays } from '../../../../ports/outbound/persistence/organizations/expired-organization-creation-replays.port.js';
import {
  ORGANIZATION_CREATION_REPLAY_PURGE_BATCH,
  ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS,
  PurgeOrganizationCreationReplays,
} from './purge-organization-creation-replays.use-case.js';

/** A fake store of expired records answering a fixed sequence of deletes. */
class ScriptedExpiredReplays implements ExpiredOrganizationCreationReplays {
  // #region Properties
  /** The windows each delete was given. */
  public readonly windows: OrganizationCreationReplayPurgeWindow[] = [];
  // #endregion

  // #region Constructor
  /**
   * Takes the answers of the deletes, in order.
   *
   * @param answers - How many rows each delete removes, or the error it rejects with.
   * @param onPurge - Runs at each delete, as time passing would.
   */
  public constructor(
    private readonly answers: (number | Error)[],
    private readonly onPurge: () => void = (): void => undefined,
  ) {}
  // #endregion

  // #region Methods
  /** Answers the next scripted delete. */
  public purge(_limit: number, window: OrganizationCreationReplayPurgeWindow): Promise<number> {
    this.windows.push(window);
    this.onPurge();
    const answer: number | Error | undefined = this.answers.shift();
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? 0);
  }
  // #endregion
}

describe('PurgeOrganizationCreationReplays', () => {
  it('deletes full batches until one is short, each bounded by the end of the budget and the job signal', async () => {
    const expired = new ScriptedExpiredReplays([
      ORGANIZATION_CREATION_REPLAY_PURGE_BATCH,
      ORGANIZATION_CREATION_REPLAY_PURGE_BATCH,
      12,
    ]);
    const signal: AbortSignal = new AbortController().signal;

    const deleted: number = await new PurgeOrganizationCreationReplays(
      expired,
      () => 1_000,
    ).execute(signal);

    expect(deleted).toBe(2 * ORGANIZATION_CREATION_REPLAY_PURGE_BATCH + 12);
    expect(expired.windows).toEqual(
      Array.from({ length: 3 }, () => ({
        deadline: 1_000 + ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS,
        signal,
      })),
    );
  });

  it('stops once its budget is spent, leaving the rest to the next tick', async () => {
    const clock = { now: 0 };
    const expired = new ScriptedExpiredReplays(
      Array.from({ length: 10 }, () => ORGANIZATION_CREATION_REPLAY_PURGE_BATCH),
      () => {
        clock.now += ORGANIZATION_CREATION_REPLAY_PURGE_BUDGET_MS / 2;
      },
    );

    const deleted: number = await new PurgeOrganizationCreationReplays(
      expired,
      () => clock.now,
    ).execute(new AbortController().signal);

    expect(deleted).toBe(2 * ORGANIZATION_CREATION_REPLAY_PURGE_BATCH);
  });

  it('fails the run when a delete is cut short, so the queue retries it', async () => {
    const cutShort = new OrganizationCreationReplayPurgeCutShortError('deadline');
    const expired = new ScriptedExpiredReplays([cutShort]);

    await expect(
      new PurgeOrganizationCreationReplays(expired).execute(new AbortController().signal),
    ).rejects.toBe(cutShort);
  });

  it('starts no delete once the job is aborted', async () => {
    const controller: AbortController = new AbortController();
    controller.abort();
    const expired = new ScriptedExpiredReplays([1]);

    await expect(
      new PurgeOrganizationCreationReplays(expired).execute(controller.signal),
    ).rejects.toThrow();
    expect(expired.windows).toEqual([]);
  });
});
