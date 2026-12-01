import { describe, expect, it } from 'vitest';

import { toExactInstant } from './audit-instant.validation.js';

describe('exact instants of the audit log', () => {
  it('keeps every microsecond a Date would round away, in UTC', () => {
    expect(toExactInstant('2026-11-07T18:03:00.000123Z')).toEqual({
      iso: '2026-11-07T18:03:00.000123Z',
      micros: 1_794_074_580_000_123n,
    });
    expect(toExactInstant('2026-11-07T19:03:00.5+01:00').iso).toBe('2026-11-07T18:03:00.500000Z');
    expect(toExactInstant('2026-11-07T18:03:00Z').iso).toBe('2026-11-07T18:03:00.000000Z');
  });

  it('orders two bounds of one millisecond by their microseconds', () => {
    expect(toExactInstant('2026-11-07T18:03:00.000201Z').micros).toBeGreaterThan(
      toExactInstant('2026-11-07T18:03:00.000200Z').micros,
    );
  });

  it('rounds digits beyond the microsecond to the nearest one', () => {
    expect(toExactInstant('2026-11-07T18:03:00.9999995Z').iso).toBe('2026-11-07T18:03:01.000000Z');
    expect(toExactInstant('2026-11-07T18:03:00.0000014Z').iso).toBe('2026-11-07T18:03:00.000001Z');
  });
});
