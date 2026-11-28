import type {
  SystemTransactionRunner,
  TenantTransactionRunner,
} from '@cadenway/nest-common/database';
import type { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import { describe, expect, it } from 'vitest';

import { DrizzleOrganizationsUnitOfWork } from './drizzle-organizations.unit-of-work.js';

/**
 * An error of `pg` with a SQLSTATE, as Drizzle wraps it.
 *
 * @param code - The SQLSTATE.
 * @param message - The message of the server.
 * @returns The wrapped error.
 */
function databaseError(code: string, message: string): Error {
  const database: Error & { code?: string } = new Error(message);
  database.code = code;
  return new Error('Failed query', { cause: database });
}

/** A step of a fake runner: the work of an attempt, or a failure of its setup or commit. */
type Step =
  | { readonly kind: 'work' }
  | { readonly kind: 'setup'; readonly error: Error }
  | { readonly kind: 'commit'; readonly error: Error };

/**
 * A tenant runner that plays its attempts as scripted, retrying after a failed one, as the kit's
 * runner retries a deadlock.
 *
 * @param steps - The attempts, in order.
 * @returns The runner.
 */
function scriptedRunner(steps: readonly Step[]): TenantTransactionRunner {
  return {
    run: async <TResult>(work: (scope: unknown) => Promise<TResult>): Promise<TResult> => {
      let last: unknown;
      for (const step of steps) {
        try {
          if (step.kind === 'setup') {
            throw step.error;
          }
          const result: TResult = await work({ db: {} });
          if (step.kind === 'commit') {
            throw step.error;
          }
          return result;
        } catch (error) {
          last = error;
        }
      }
      throw last;
    },
  } as unknown as TenantTransactionRunner;
}

/**
 * A unit of work on a scripted runner.
 *
 * @param steps - The attempts of the runner.
 * @returns The unit of work.
 */
function unitOfWorkOn(steps: readonly Step[]): DrizzleOrganizationsUnitOfWork {
  return new DrizzleOrganizationsUnitOfWork(
    scriptedRunner(steps),
    {} as SystemTransactionRunner,
    {} as OutboxWriter,
    { wake: (): void => undefined } as unknown as OutboxRelay,
  );
}

describe('DrizzleOrganizationsUnitOfWork.timeoutOf', () => {
  const statementTimeout = (): Error =>
    databaseError('57014', 'canceling statement due to statement timeout');

  it('tells a timeout that cancelled a statement of the work, before any commit', async () => {
    const cancelled: Error = statementTimeout();
    const unitOfWork = unitOfWorkOn([{ kind: 'work' }]);

    const caught: unknown = await unitOfWork
      .runInRequestOrganization((): Promise<never> => Promise.reject(cancelled))
      .catch((error: unknown) => error);

    expect(caught).toBe(cancelled);
    expect(unitOfWork.timeoutOf(caught)).toBe('statement');
  });

  it('never attributes a timeout of the setup of a retried attempt to the work of an earlier one', async () => {
    const deadlock: Error = databaseError('40P01', 'deadlock detected');
    const setup: Error = statementTimeout();
    const unitOfWork = unitOfWorkOn([{ kind: 'work' }, { kind: 'setup', error: setup }]);
    let attempts = 0;

    const caught: unknown = await unitOfWork
      .runInRequestOrganization((): Promise<never> => {
        attempts += 1;
        return Promise.reject(deadlock);
      })
      .catch((error: unknown) => error);

    // The first attempt's work failed on a deadlock; the retry timed out in its setup, never in
    // the work.
    expect(attempts).toBe(1);
    expect(caught).toBe(setup);
    expect(unitOfWork.timeoutOf(caught)).toBeNull();
  });

  it('never attributes a failure of the commit, nor an explicit cancel, to a timeout of the work', async () => {
    const commit: Error = statementTimeout();
    const committing = unitOfWorkOn([{ kind: 'commit', error: commit }]);
    const failedCommit: unknown = await committing
      .runInRequestOrganization((): Promise<string> => Promise.resolve('done'))
      .catch((error: unknown) => error);
    expect(committing.timeoutOf(failedCommit)).toBeNull();

    // The deferred lease trigger aborting the COMMIT is a confirmed rollback, whatever the phase.
    const refusal: Error & { code?: string; constraint?: string } = new Error(
      'The record of the invitation batch comes after its lease.',
    );
    refusal.code = 'P0001';
    refusal.constraint = 'invitation_batch_replays_record_within_lease';
    const late: Error = new Error('Failed query', { cause: refusal });
    const refusing = unitOfWorkOn([{ kind: 'commit', error: late }]);
    const refused: unknown = await refusing
      .runInRequestOrganization((): Promise<string> => Promise.resolve('done'))
      .catch((error: unknown) => error);
    expect(refusing.timeoutOf(refused)).toBe('lease');

    const cancel: Error = databaseError('57014', 'canceling statement due to user request');
    const cancelling = unitOfWorkOn([{ kind: 'work' }]);
    const cancelled: unknown = await cancelling
      .runInRequestOrganization((): Promise<never> => Promise.reject(cancel))
      .catch((error: unknown) => error);
    expect(cancelling.timeoutOf(cancelled)).toBeNull();
  });
});
