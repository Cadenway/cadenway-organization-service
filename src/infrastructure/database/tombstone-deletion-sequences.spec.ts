import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, it, vi } from 'vitest';

import { finishTombstoneDeletionSequences } from './tombstone-deletion-sequences.js';

/** A system runner whose committed batches return the supplied organization IDs. */
function runnerWithBatches(batches: readonly (readonly string[] | Error)[]) {
  const remaining = [...batches];
  const execute = vi.fn<(query: SQL) => Promise<{ rows: { organization_id: string }[] }>>(() => {
    const batch = remaining.shift() ?? [];
    if (batch instanceof Error) return Promise.reject(batch);
    return Promise.resolve({ rows: batch.map((organization_id) => ({ organization_id })) });
  });
  const run = vi.fn(async (work: (scope: TransactionScope) => Promise<unknown>) =>
    work({ db: { execute } } as unknown as TransactionScope),
  );
  return { runner: { run } as unknown as SystemTransactionRunner, run, execute };
}

it('commits bounded keyset batches and repeats a pass for later eligible rows', async () => {
  const first = '00000000-0000-4000-8000-000000000001';
  const last = '00000000-0000-4000-8000-000000000002';
  const late = '00000000-0000-4000-8000-000000000000';
  const { runner, run, execute } = runnerWithBatches([[last, first], [], [late], [], []]);
  await finishTombstoneDeletionSequences(runner);
  expect(run).toHaveBeenCalledTimes(5);
  const dialect = new PgDialect();
  const firstQuery = execute.mock.calls[0]?.[0];
  const secondQuery = execute.mock.calls[1]?.[0];
  const nextPass = execute.mock.calls[2]?.[0];
  if (firstQuery === undefined || secondQuery === undefined || nextPass === undefined)
    throw new Error('Missing batch');
  expect(dialect.sqlToQuery(firstQuery).params).toEqual([null, null, 500]);
  expect(dialect.sqlToQuery(secondQuery).params).toEqual([last, last, 500]);
  expect(dialect.sqlToQuery(nextPass).params).toEqual([null, null, 500]);
});

it('stops on an empty pass and permits a failed batch to be retried on a later run', async () => {
  const failure = new Error('database unavailable');
  const { runner, run } = runnerWithBatches([
    ['00000000-0000-4000-8000-000000000001'],
    failure,
    [],
    [],
  ]);
  await expect(finishTombstoneDeletionSequences(runner)).rejects.toBe(failure);
  await expect(finishTombstoneDeletionSequences(runner)).resolves.toBeUndefined();
  expect(run).toHaveBeenCalledTimes(3);
});
