import { describe, expect, it } from 'vitest';

import { leaseTimeoutsOf } from './drizzle-invitation-batch-replay.repository.js';

describe('leaseTimeoutsOf', () => {
  it('lets the lease govern a timeout only when it is strictly shorter than the role', () => {
    // A fresh lease: 20 s left, under the role's 10 s statement and 30 s idle limits.
    expect(leaseTimeoutsOf(20_000, 10_000, 30_000)).toEqual({
      statementMs: 10_000,
      idleMs: 10_000,
      governsStatements: false,
      governsIdle: false,
    });
    // A lease near its end: 1.5 s left.
    expect(leaseTimeoutsOf(1_500, 10_000, 30_000)).toEqual({
      statementMs: 1_500,
      idleMs: 1_500,
      governsStatements: true,
      governsIdle: true,
    });
  });

  it('keeps the role governing on a tie, so a cancellation at that shared limit stays its own', () => {
    expect(leaseTimeoutsOf(10_000, 10_000, 30_000)).toEqual({
      statementMs: 10_000,
      idleMs: 10_000,
      governsStatements: false,
      governsIdle: false,
    });
    expect(leaseTimeoutsOf(8_000, 0, 8_000)).toEqual({
      statementMs: 8_000,
      idleMs: 8_000,
      governsStatements: true,
      governsIdle: false,
    });
  });

  it('reads a role limit of 0 as none, and caps the idle timeout by the statement timeout', () => {
    expect(leaseTimeoutsOf(20_000, 0, 0)).toEqual({
      statementMs: 20_000,
      idleMs: 20_000,
      governsStatements: true,
      governsIdle: true,
    });
    expect(leaseTimeoutsOf(20_000, 5_000, 0)).toMatchObject({ idleMs: 5_000, governsIdle: false });
  });
});
