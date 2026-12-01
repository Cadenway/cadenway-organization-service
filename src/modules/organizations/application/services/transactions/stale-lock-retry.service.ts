import { StaleLockSetError } from '../../models/transactions/stale-lock-set-error.model.js';

/**
 * Constant ATTEMPTS
 *
 * @description
 * How many times a unit of work runs when its lock set went stale: a concurrent change of the same
 * transfer each time is not expected more than once.
 *
 * @type {number}
 */
const ATTEMPTS: number = 3;

/**
 * Function retryOnStaleLockSet
 *
 * @description
 * Runs a unit of work again, from a new transaction, while it rejects with `StaleLockSetError`, at
 * most three times; the last rejection, or any other error, passes through.
 *
 * @param {() => Promise<TResult>} run - One run of the unit of work.
 * @returns {Promise<TResult>} What the run that committed resolved with.
 */
export async function retryOnStaleLockSet<TResult>(run: () => Promise<TResult>): Promise<TResult> {
  for (let attempt: number = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= ATTEMPTS || !StaleLockSetError.within(error)) {
        throw error;
      }
    }
  }
}
