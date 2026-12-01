import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ConcurrentIndexLockTimeoutError,
  finishConcurrentIndex,
  retryOnLockTimeout,
} from './concurrent-index.js';
import type { ConcurrentIndex } from './concurrent-index.js';

const index: ConcurrentIndex = {
  table: 'members',
  name: 'members_user_organization_active_index',
  columns: ['user_id', 'organization_id', 'id'],
  where: 'removed_at is null',
  catalogPredicate: '(removed_at IS NULL)',
  tableMigration: 'members',
  description: 'account and organization index of the active members',
  replaces: 'members_user_active_index',
};

const dropReplaced = 'drop index concurrently if exists public.members_user_active_index';

/** A query of the fake session: the statement in, the rows out. */
type FakeQuery = (text: string) => Promise<{ readonly rows: readonly unknown[] }>;

/** A PostgreSQL error with its SQLSTATE, as `pg` raises it. */
function databaseError(code: string): Error {
  return Object.assign(new Error(`SQLSTATE ${code}`), { code });
}

/**
 * A migrator session whose catalog reads answer `states` in turn (the last one repeated) and whose
 * drop of the replaced index answers each of `drops` in turn.
 */
function session(
  states: readonly string[],
  drops: readonly (Error | null)[] = [],
): { readonly client: pg.PoolClient; readonly query: ReturnType<typeof vi.fn<FakeQuery>> } {
  const answers = [...states];
  const outcomes = [...drops];
  const query = vi.fn<FakeQuery>((text) => {
    if (text.includes('pg_try_advisory_lock')) {
      return Promise.resolve({ rows: [{ acquired: true }] });
    }
    if (text.includes('index_state')) {
      const state = answers.length > 1 ? answers.shift() : answers[0];
      return Promise.resolve({ rows: [{ index_state: state }] });
    }
    if (text.startsWith(dropReplaced)) {
      const outcome = outcomes.shift() ?? null;
      return outcome === null ? Promise.resolve({ rows: [] }) : Promise.reject(outcome);
    }
    return Promise.resolve({ rows: [] });
  });
  return { client: { query } as unknown as pg.PoolClient, query };
}

/** The statements a session received that contain `fragment`. */
function statements(query: ReturnType<typeof vi.fn<FakeQuery>>, fragment: string): number {
  return query.mock.calls.filter(([text]) => text.includes(fragment)).length;
}

describe('finishConcurrentIndex', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('builds a missing index, checks it is valid, then drops the index it replaces', async () => {
    const { client, query } = session(['missing', 'valid']);

    await expect(finishConcurrentIndex(client, index)).resolves.toBeUndefined();

    expect(statements(query, 'create index concurrently if not exists')).toBe(1);
    expect(statements(query, 'index_state')).toBe(2);
    expect(statements(query, dropReplaced)).toBe(1);
  });

  it.each([
    ['invalid', /is invalid after its build/u],
    ['divergent', /is divergent after its build/u],
    ['missing', /is missing after its build/u],
  ])(
    'refuses an index left %s after its build and keeps the replaced one',
    async (state, message) => {
      // `if not exists` skipped the build: an index of that name appeared after the first read.
      const { client, query } = session(['missing', state]);

      await expect(finishConcurrentIndex(client, index)).rejects.toThrow(message);
      expect(statements(query, 'drop index')).toBe(0);
      expect(statements(query, 'pg_advisory_unlock')).toBe(1);
    },
  );

  it('retries a lock timeout with doubling pauses, reading the catalog again each time', async () => {
    vi.useFakeTimers();
    const { client, query } = session(
      ['valid'],
      [databaseError('55P03'), databaseError('55P03'), null],
    );
    const report = vi.fn();

    const finished = finishConcurrentIndex(client, index, report);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(finished).resolves.toBeUndefined();

    expect(report.mock.calls).toEqual([
      [{ index: index.name, nextAttempt: 2, attempts: 5, delayMs: 1_000 }],
      [{ index: index.name, nextAttempt: 3, attempts: 5, delayMs: 2_000 }],
    ]);
    expect(statements(query, 'index_state')).toBe(3);
    expect(statements(query, 'pg_advisory_unlock')).toBe(3);
  });

  it('reports the fifth lock timeout as a lock timeout failure, its cause the last error', async () => {
    vi.useFakeTimers();
    const last = databaseError('55P03');
    const { client, query } = session(
      ['valid'],
      [...Array.from({ length: 4 }, () => databaseError('55P03')), last],
    );
    const report = vi.fn();

    const finished = finishConcurrentIndex(client, index, report);
    const outcome = expect(finished).rejects.toSatisfy(
      (error: unknown) => error instanceof ConcurrentIndexLockTimeoutError && error.cause === last,
    );
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 8_000);
    await outcome;

    expect(report).toHaveBeenCalledTimes(4);
    expect(statements(query, dropReplaced)).toBe(5);
  });

  it('runs a migration transaction again after a deadlock or a lock timeout wrapped by Drizzle', async () => {
    vi.useFakeTimers();
    const wrapped = (code: string): Error =>
      Object.assign(new Error('Failed query'), { cause: databaseError(code) });
    const outcomes: (Error | null)[] = [wrapped('40P01'), wrapped('55P03'), null];
    const work = vi.fn(() => {
      const outcome = outcomes.shift() ?? null;
      return outcome === null ? Promise.resolve() : Promise.reject(outcome);
    });
    const report = vi.fn();

    const finished = retryOnLockTimeout('the migration transaction', work, report);
    await vi.advanceTimersByTimeAsync(1_000 + 2_000);
    await expect(finished).resolves.toBeUndefined();

    expect(work).toHaveBeenCalledTimes(3);
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('never retries another error', async () => {
    const { client, query } = session(['valid'], [databaseError('57014')]);
    const report = vi.fn();

    await expect(finishConcurrentIndex(client, index, report)).rejects.toMatchObject({
      code: '57014',
    });
    expect(report).not.toHaveBeenCalled();
    expect(statements(query, 'index_state')).toBe(1);
  });

  it('never retries an index of another definition and drops nothing', async () => {
    const { client, query } = session(['divergent']);

    await expect(finishConcurrentIndex(client, index)).rejects.toThrow(
      /differs from the expected definition/u,
    );
    expect(statements(query, 'drop index')).toBe(0);
    expect(statements(query, 'index_state')).toBe(1);
  });
});
