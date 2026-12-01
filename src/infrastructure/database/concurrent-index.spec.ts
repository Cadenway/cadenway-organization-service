import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { finishConcurrentIndex } from './concurrent-index.js';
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

/** A PostgreSQL error with its SQLSTATE, as `pg` raises it. */
function databaseError(code: string): Error {
  return Object.assign(new Error(`SQLSTATE ${code}`), { code });
}

/** A query of the fake session: the statement in, the rows out. */
type FakeQuery = (text: string) => Promise<{ readonly rows: readonly unknown[] }>;

/**
 * A migrator session whose catalog reads report a valid index and whose drop of the replaced index
 * answers each of `drops` in turn.
 */
function session(drops: readonly (Error | null)[]) {
  const outcomes = [...drops];
  const query = vi.fn<FakeQuery>((text) => {
    if (text.includes('pg_try_advisory_lock'))
      return Promise.resolve({ rows: [{ acquired: true }] });
    if (text.includes('index_state')) return Promise.resolve({ rows: [{ index_state: 'valid' }] });
    if (text.startsWith('drop index concurrently if exists public.members_user_active_index')) {
      const outcome = outcomes.shift() ?? null;
      return outcome === null ? Promise.resolve({ rows: [] }) : Promise.reject(outcome);
    }
    return Promise.resolve({ rows: [] });
  });
  return { client: { query } as unknown as pg.PoolClient, query };
}

/** The statements a session received that match `fragment`. */
function statements(query: ReturnType<typeof vi.fn<FakeQuery>>, fragment: string): number {
  return query.mock.calls.filter(([text]) => text.includes(fragment)).length;
}

describe('finishConcurrentIndex', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries a lock timeout with doubling pauses, reading the catalog again each time', async () => {
    vi.useFakeTimers();
    const { client, query } = session([databaseError('55P03'), databaseError('55P03'), null]);
    const report = vi.fn();

    const finished = finishConcurrentIndex(client, index, report);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(finished).resolves.toBeUndefined();

    expect(report.mock.calls).toEqual([
      [
        'A lock wait timed out while finishing the account and organization index of the active members; attempt 2 of 5 in 1000 ms.',
      ],
      [
        'A lock wait timed out while finishing the account and organization index of the active members; attempt 3 of 5 in 2000 ms.',
      ],
    ]);
    expect(statements(query, 'index_state')).toBe(3);
    expect(statements(query, 'pg_advisory_unlock')).toBe(3);
  });

  it('stops after the fifth lock timeout', async () => {
    vi.useFakeTimers();
    const { client, query } = session(Array.from({ length: 5 }, () => databaseError('55P03')));
    const report = vi.fn();

    const finished = finishConcurrentIndex(client, index, report);
    const outcome = expect(finished).rejects.toMatchObject({ code: '55P03' });
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 8_000);
    await outcome;

    expect(report).toHaveBeenCalledTimes(4);
    expect(
      statements(query, 'drop index concurrently if exists public.members_user_active_index'),
    ).toBe(5);
  });

  it('never retries another error', async () => {
    const { client, query } = session([databaseError('57014')]);
    const report = vi.fn();

    await expect(finishConcurrentIndex(client, index, report)).rejects.toMatchObject({
      code: '57014',
    });
    expect(report).not.toHaveBeenCalled();
    expect(statements(query, 'index_state')).toBe(1);
  });

  it('never retries an index of another definition and drops nothing', async () => {
    const query = vi.fn<FakeQuery>((text) =>
      Promise.resolve(
        text.includes('pg_try_advisory_lock')
          ? { rows: [{ acquired: true }] }
          : text.includes('index_state')
            ? { rows: [{ index_state: 'divergent' }] }
            : { rows: [] },
      ),
    );
    const client = { query } as unknown as pg.PoolClient;

    await expect(finishConcurrentIndex(client, index)).rejects.toThrow(
      /differs from the expected definition/u,
    );
    expect(statements(query, 'drop index')).toBe(0);
    expect(statements(query, 'index_state')).toBe(1);
  });
});
