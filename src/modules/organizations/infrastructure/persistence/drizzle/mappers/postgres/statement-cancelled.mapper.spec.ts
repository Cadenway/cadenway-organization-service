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
