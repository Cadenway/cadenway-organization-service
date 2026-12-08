import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import type { OrganizationCreationReplayPurgeCutShortError } from '../../../../../application/models/organizations/organization-creation-replay-purge-cut-short.model.js';
import type { OrganizationCreationReplayPurgeWindow } from '../../../../../application/models/organizations/organization-creation-replay-purge-window.model.js';
import type { ExpiredOrganizationCreationReplays } from '../../../../../application/ports/outbound/persistence/organizations/expired-organization-creation-replays.port.js';
import type { DiscardableSystemTransactions } from '../../transactions/invitations/discardable-system.transaction.js';
import { expiredOrganizationCreationPurgeOf } from './drizzle-organization-creation-replay.repository.js';

/**
 * Constant SERVER_TIMEOUT_GRACE_MS
 *
 * @description
 * How much longer than the time left the server's own timeouts of a purge transaction run: the
 * client gives up first, at its deadline, and destroys the connection; the server's timeouts are
 * the backstop for the locks a discarded transaction may hold until the server notices.
 *
 * @type {number}
 */
const SERVER_TIMEOUT_GRACE_MS: number = 1_000;

/**
 * Class DiscardableExpiredOrganizationCreationReplays
 *
 * @description
 * `ExpiredOrganizationCreationReplays` on `DiscardableSystemTransactions`: each delete is a system
 * transaction of its own on a pooled connection the purge can discard. The call races the deadline
 * of its window and the abort of its job from the start of the transaction to its commit: whichever
 * comes first destroys the connection on the client side, so the pending statement rejects at once,
 * however stalled the socket is, the pool frees the slot, and the call rejects with an
 * `OrganizationCreationReplayPurgeCutShortError`. A call that waits for a pooled connection when
 * that happens gives it back unused once the pool hands it over (bounded by the pool's connection
 * timeout). The transaction also sets `statement_timeout` and `idle_in_transaction_session_timeout`
 * to the time left plus `SERVER_TIMEOUT_GRACE_MS`.
 */
export class DiscardableExpiredOrganizationCreationReplays implements ExpiredOrganizationCreationReplays {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the purge to discardable system transactions. The application model of the error a
   * cut-short call rejects with is given by the composition, since an adapter may only name it as
   * a type.
   *
   * @param {DiscardableSystemTransactions} system - The discardable system transactions.
   * @param {(trigger: OrganizationCreationReplayPurgeCutShortError['trigger'], cause?: unknown) => OrganizationCreationReplayPurgeCutShortError} cutShort -
   * Builds the error of a call cut short, with the error the transaction settled with as its cause.
   * @param {() => number} now - The monotonic clock of the deadlines, in milliseconds.
   * @constructor
   */
  public constructor(
    private readonly system: Pick<DiscardableSystemTransactions, 'run'>,
    private readonly cutShort: (
      trigger: OrganizationCreationReplayPurgeCutShortError['trigger'],
      cause?: unknown,
    ) => OrganizationCreationReplayPurgeCutShortError,
    private readonly now: () => number = (): number => performance.now(),
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method purge
   *
   * @description
   * Deletes at most `limit` expired rows, the oldest first, in one system transaction over by the
   * deadline of `window`.
   *
   * @param {number} limit - The most rows to delete.
   * @param {OrganizationCreationReplayPurgeWindow} window - The deadline and the abort signal.
   * @returns {Promise<number>} How many rows it deleted.
   * @throws {OrganizationCreationReplayPurgeCutShortError} When the deadline or the abort came
   * first, before or during the transaction.
   */
  public async purge(
    limit: number,
    window: OrganizationCreationReplayPurgeWindow,
  ): Promise<number> {
    const left: number = window.deadline - this.now();
    if (window.signal.aborted || left <= 0) {
      throw this.cutShort(window.signal.aborted ? 'abort' : 'deadline');
    }
    const discard: AbortController = new AbortController();
    const cut: { trigger: OrganizationCreationReplayPurgeCutShortError['trigger'] | null } = {
      trigger: null,
    };
    const giveUp = (trigger: OrganizationCreationReplayPurgeCutShortError['trigger']): void => {
      if (cut.trigger === null) {
        cut.trigger = trigger;
        discard.abort();
      }
    };
    const onAbort = (): void => {
      giveUp('abort');
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
      giveUp('deadline');
    }, left);
    window.signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.system.run(
        async ({ db }: { readonly db: TransactionDatabase }): Promise<number> => {
          const timeout: string = `${String(Math.max(1, Math.floor(left + SERVER_TIMEOUT_GRACE_MS)))}ms`;
          await db.execute(
            sql`select set_config('statement_timeout', ${timeout}, true),
                       set_config('idle_in_transaction_session_timeout', ${timeout}, true)`,
          );
          const result = await db.execute(expiredOrganizationCreationPurgeOf(limit));
          return result.rowCount ?? 0;
        },
        {},
        discard.signal,
      );
    } catch (error) {
      if (cut.trigger !== null) {
        throw this.cutShort(cut.trigger, error);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      window.signal.removeEventListener('abort', onAbort);
    }
  }
  // #endregion
}
