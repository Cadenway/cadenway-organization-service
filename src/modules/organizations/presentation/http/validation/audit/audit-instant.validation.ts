/** `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)`, the `date-time` the generated validators accept. */
const INSTANT: RegExp =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/u;

/** One second in microseconds. */
const SECOND: bigint = 1_000_000n;

/**
 * A period bound of the audit log, exact as sent and as the database compares it.
 */
export interface ExactInstant {
  // #region Properties
  /** Whole seconds since the Unix epoch, in UTC. */
  readonly seconds: bigint;

  /** The fractional digits as sent, without trailing zeros, any number of them. */
  readonly fraction: string;

  /**
   * The bound for the database, which stores microseconds: the instant rounded up to the next
   * microsecond when it has more digits, in UTC with six fractional digits. Rounding up keeps both
   * bounds exact for stored instants: an instant is at or after `from` exactly when it is at or
   * after `from` rounded up, and before `to` exactly when it is before `to` rounded up.
   */
  readonly iso: string;
  // #endregion
}

/**
 * Two digits.
 *
 * @param {number} value - A number below 100.
 * @returns {string} It on two digits.
 */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Reads a `date-time` the query validator accepted exactly, without the millisecond rounding of a
 * `Date` and with its year as written (`Date.UTC` would read `0001` as 1901). A bound whose UTC
 * year falls outside 0001 to 9999, which `timestamptz` cannot take as written, is refused.
 *
 * @param {string} value - An instant the generated validator accepted.
 * @returns {ExactInstant | null} The instant, or `null` for one outside the supported years.
 */
export function toExactInstant(value: string): ExactInstant | null {
  const parts: RegExpExecArray | null = INSTANT.exec(value);
  if (parts === null) {
    return null;
  }
  const [, year, month, day, hour, minute, second, digits, sign, offsetHours, offsetMinutes] =
    parts;
  const local: Date = new Date(0);
  local.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  local.setUTCHours(Number(hour), Number(minute), Number(second), 0);
  const offsetMs: number =
    sign === undefined
      ? 0
      : (sign === '-' ? -1 : 1) * (Number(offsetHours) * 60 + Number(offsetMinutes)) * 60_000;
  const seconds: bigint = BigInt((local.getTime() - offsetMs) / 1000);
  const fraction: string = (digits ?? '').replace(/0+$/u, '');
  const roundUp: bigint = /[1-9]/u.test(fraction.slice(6)) ? 1n : 0n;
  const micros: bigint = seconds * SECOND + BigInt(fraction.padEnd(6, '0').slice(0, 6)) + roundUp;
  const remainder: bigint = ((micros % SECOND) + SECOND) % SECOND;
  const utc: Date = new Date(Number((micros - remainder) / SECOND) * 1000);
  const utcYear: number = utc.getUTCFullYear();
  if (utcYear < 1 || utcYear > 9999) {
    return null;
  }
  const iso: string =
    `${String(utcYear).padStart(4, '0')}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())}:${pad(utc.getUTCSeconds())}` +
    `.${remainder.toString().padStart(6, '0')}Z`;
  return { seconds, fraction, iso };
}

/**
 * Orders two bounds exactly as sent, every fractional digit included.
 *
 * @param {ExactInstant} left - A bound.
 * @param {ExactInstant} right - Another bound.
 * @returns {number} Negative, zero or positive as `left` is before, equal to or after `right`.
 */
export function compareInstants(left: ExactInstant, right: ExactInstant): number {
  if (left.seconds !== right.seconds) {
    return left.seconds < right.seconds ? -1 : 1;
  }
  const length: number = Math.max(left.fraction.length, right.fraction.length);
  const a: string = left.fraction.padEnd(length, '0');
  const b: string = right.fraction.padEnd(length, '0');
  return a === b ? 0 : a < b ? -1 : 1;
}
