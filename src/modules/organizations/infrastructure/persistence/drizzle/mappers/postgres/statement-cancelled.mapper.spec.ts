import { TransactionConnectionLostError } from '@cadenway/nest-common/database';
import { describe, expect, it } from 'vitest';

import { isLeaseRefusal, timeoutCancellationOf } from './statement-cancelled.mapper.js';

/**
 * An error of `pg` with a SQLSTATE, as Drizzle wraps it.
 *
 * @param code - The SQLSTATE.
 * @param message - The message of the server.
 * @returns The wrapped error.
 */
function wrapped(code: string, message: string): Error {
  const database: Error & { code?: string } = new Error(message);
  database.code = code;
  return new Error('Failed query', { cause: database });
}

describe('isLeaseRefusal', () => {
  it('tells the abort of the lease trigger from any other raised exception', () => {
    const refusal: Error & { code?: string; constraint?: string } = new Error(
      'The record of the invitation batch comes after its lease.',
    );
    refusal.code = 'P0001';
    refusal.constraint = 'invitation_batch_replays_record_within_lease';
    expect(isLeaseRefusal(new Error('Failed query', { cause: refusal }))).toBe(true);

    const other: Error & { code?: string } = new Error('something else');
    other.code = 'P0001';
    expect(isLeaseRefusal(other)).toBe(false);
    expect(isLeaseRefusal(wrapped('57014', 'canceling statement due to statement timeout'))).toBe(
      false,
    );
  });
});

describe('timeoutCancellationOf', () => {
  it('tells a statement timeout and an idle-in-transaction timeout of the transaction', () => {
    expect(
      timeoutCancellationOf(wrapped('57014', 'canceling statement due to statement timeout')),
    ).toBe('statement');
    expect(
      timeoutCancellationOf(
        wrapped('25P03', 'terminating connection due to idle-in-transaction timeout'),
      ),
    ).toBe('idle');
  });

  it('reads the session the server ended between two statements from the loss the kit appends', () => {
    const emitted: Error & { code?: string } = new Error(
      'terminating connection due to idle-in-transaction timeout',
    );
    emitted.code = '25P03';
    const next = (phase: 'before-commit' | 'commit-sent', error: unknown): Error =>
      new Error('Failed query', {
        cause: new Error('Client has encountered a connection error and is not queryable', {
          cause: new TransactionConnectionLostError(phase, error),
        }),
      });

    expect(timeoutCancellationOf(next('before-commit', emitted))).toBe('idle');
    // Once COMMIT was sent the outcome is unknown: nothing is read as a timeout.
    expect(timeoutCancellationOf(next('commit-sent', emitted))).toBeNull();
    // A session ended for another reason is no timeout of the transaction.
    const terminated: Error & { code?: string } = new Error('terminating connection');
    terminated.code = '57P01';
    expect(timeoutCancellationOf(next('before-commit', terminated))).toBeNull();
  });

  it('reads the 25P03 the query in flight rejected with, before a generic disconnect loss', () => {
    // pg rejects the active query with the 25P03 it receives, then emits a generic error, which
    // the kit appends as a loss without SQLSTATE.
    const disconnect: Error = new Error('Connection terminated unexpectedly');
    const direct: Error & { code?: string } = new Error(
      'terminating connection due to idle-in-transaction timeout',
      { cause: new TransactionConnectionLostError('before-commit', disconnect) },
    );
    direct.code = '25P03';

    expect(timeoutCancellationOf(new Error('Failed query', { cause: direct }))).toBe('idle');
  });

  it('reads the 25P03 the client emitted as the loss when the next query only failed generically', () => {
    const emitted: Error & { code?: string } = new Error(
      'terminating connection due to idle-in-transaction timeout',
    );
    emitted.code = '25P03';
    // The rejection already holds the emitted error higher up, so the loss has no cause.
    const loss = new TransactionConnectionLostError('before-commit', emitted);
    const generic: Error = new Error(
      'Client has encountered a connection error and is not queryable',
      {
        cause: loss,
      },
    );

    expect(timeoutCancellationOf(new Error('Failed query', { cause: generic }))).toBe('idle');
  });

  it('reads nothing as a timeout once COMMIT was sent, even with a 25P03 earlier in the chain', () => {
    const direct: Error & { code?: string } = new Error(
      'terminating connection due to idle-in-transaction timeout',
      {
        cause: new TransactionConnectionLostError(
          'commit-sent',
          new Error('Connection terminated unexpectedly'),
        ),
      },
    );
    direct.code = '25P03';

    expect(timeoutCancellationOf(new Error('Failed query', { cause: direct }))).toBeNull();
  });

  it('fails safe on a statement timeout reported in another language', () => {
    expect(
      timeoutCancellationOf(
        wrapped('57014', "annulation de la requête à cause du délai d'expiration de l'instruction"),
      ),
    ).toBeNull();
  });

  it('keeps an explicit cancel and any other error as they are', () => {
    expect(
      timeoutCancellationOf(wrapped('57014', 'canceling statement due to user request')),
    ).toBeNull();
    expect(
      timeoutCancellationOf(wrapped('55P03', 'canceling statement due to lock timeout')),
    ).toBeNull();
    expect(timeoutCancellationOf(new Error('Connection terminated unexpectedly'))).toBeNull();
    expect(timeoutCancellationOf('not an error')).toBeNull();
  });
});
