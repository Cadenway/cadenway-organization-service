import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OrganizationCreationReplayPurgeCutShortError } from '../../../../../application/models/organizations/organization-creation-replay-purge-cut-short.model.js';
import type { DiscardableSystemTransactions } from '../../transactions/invitations/discardable-system.transaction.js';
import { DiscardableExpiredOrganizationCreationReplays } from './expired-organization-creation-replays.repository.js';

/**
 * A runner whose database answers each statement as `answer` says: at once, or never until the
 * connection is discarded, as a stalled socket would.
 */
class StallingSystem implements Pick<DiscardableSystemTransactions, 'run'> {
  // #region Properties
  /** The statements run, in order. */
  public readonly statements: unknown[] = [];

  /** Whether the transaction's connection was discarded. */
  public discarded: boolean = false;
  // #endregion

  // #region Constructor
  /**
   * Takes the behavior of the database.
   *
   * @param answer - `stall` to never answer the delete, or the rows it deletes.
   */
  public constructor(private readonly answer: 'stall' | number) {}
  // #endregion

  // #region Methods
  /** Runs the work on a fake database bound to the discard signal. */
  public run<TResult>(
    work: (scope: { readonly db: TransactionDatabase }) => Promise<TResult>,
    _options: unknown,
    discard: AbortSignal,
  ): Promise<TResult> {
    const execute = (statement: unknown): Promise<{ rowCount: number; rows: [] }> => {
      this.statements.push(statement);
      if (this.statements.length === 1 || this.answer !== 'stall') {
        return Promise.resolve({
          rowCount: this.answer === 'stall' ? 0 : this.answer,
          rows: [],
        });
      }
      return new Promise((_resolve, reject) => {
        discard.addEventListener('abort', () => {
          this.discarded = true;
          reject(new Error('Connection terminated'));
        });
      });
    };
    return work({ db: { execute } as unknown as TransactionDatabase });
  }
  // #endregion
}

/** Builds the error of a cut-short call, as the composition does. */
function cutShort(
  trigger: OrganizationCreationReplayPurgeCutShortError['trigger'],
  cause?: unknown,
): OrganizationCreationReplayPurgeCutShortError {
  return new OrganizationCreationReplayPurgeCutShortError(trigger, cause);
}

describe('DiscardableExpiredOrganizationCreationReplays', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers how many rows the delete removed, its timeouts set first', async () => {
    const system = new StallingSystem(7);
    const purge = new DiscardableExpiredOrganizationCreationReplays(system, cutShort, () => 0);

    await expect(
      purge.purge(1_000, { deadline: 60_000, signal: new AbortController().signal }),
    ).resolves.toBe(7);
    expect(system.statements).toHaveLength(2);
    expect(system.discarded).toBe(false);
  });

  it('destroys the connection of a stalled delete at its deadline and fails the call', async () => {
    const system = new StallingSystem('stall');
    const purge = new DiscardableExpiredOrganizationCreationReplays(system, cutShort, () => 0);

    const call: Promise<number> = purge.purge(1_000, {
      deadline: 5_000,
      signal: new AbortController().signal,
    });
    const outcome = expect(call).rejects.toMatchObject({
      name: 'OrganizationCreationReplayPurgeCutShortError',
      trigger: 'deadline',
    });
    await vi.advanceTimersByTimeAsync(5_000);

    await outcome;
    expect(system.discarded).toBe(true);
  });

  it('destroys the connection of a stalled delete when the job is aborted and fails the call', async () => {
    const system = new StallingSystem('stall');
    const purge = new DiscardableExpiredOrganizationCreationReplays(system, cutShort, () => 0);
    const controller: AbortController = new AbortController();

    const call: Promise<number> = purge.purge(1_000, {
      deadline: 60_000,
      signal: controller.signal,
    });
    const outcome = expect(call).rejects.toMatchObject({ trigger: 'abort' });
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();

    await outcome;
    expect(system.discarded).toBe(true);
  });

  it('starts no transaction past its deadline or once aborted', async () => {
    const system = new StallingSystem(1);
    const purge = new DiscardableExpiredOrganizationCreationReplays(system, cutShort, () => 10);
    const aborted: AbortController = new AbortController();
    aborted.abort();

    await expect(
      purge.purge(1_000, { deadline: 10, signal: new AbortController().signal }),
    ).rejects.toMatchObject({ trigger: 'deadline' });
    await expect(
      purge.purge(1_000, { deadline: 60_000, signal: aborted.signal }),
    ).rejects.toMatchObject({ trigger: 'abort' });
    expect(system.statements).toEqual([]);
  });
});
