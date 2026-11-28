/**
 * Constant QUERY_CANCELED
 *
 * @description
 * The SQLSTATE of a cancelled statement (`57014`), which PostgreSQL answers both for a
 * `statement_timeout` and for an explicit cancel (`pg_cancel_backend`, a client's cancel request).
 *
 * @type {string}
 */
const QUERY_CANCELED: string = '57014';

/**
 * Constant STATEMENT_TIMEOUT_MESSAGE
 *
 * @description
 * The message PostgreSQL gives a `57014` on a `statement_timeout`, the only field that tells it
 * from an explicit cancel (`canceling statement due to user request`); `pg` passes it as is.
 *
 * @type {string}
 */
const STATEMENT_TIMEOUT_MESSAGE: string = 'canceling statement due to statement timeout';

/**
 * Constant IDLE_IN_TRANSACTION_TIMEOUT
 *
 * @description
 * The SQLSTATE of a session ended on `idle_in_transaction_session_timeout` (`25P03`).
 *
 * @type {string}
 */
const IDLE_IN_TRANSACTION_TIMEOUT: string = '25P03';

/**
 * Function timeoutCancellationOf
 *
 * @description
 * Which timeout of its transaction made the server cancel a statement, from an error or one of
 * its causes (Drizzle wraps the error of `pg`): `statement` for a `statement_timeout`, `idle`
 * for `idle_in_transaction_session_timeout`; `null` for anything else, an explicit cancel
 * included.
 *
 * @param {unknown} error - What a statement rejected with.
 * @returns {'statement' | 'idle' | null} The timeout, or `null`.
 */
export function timeoutCancellationOf(error: unknown): 'statement' | 'idle' | null {
  let current: unknown = error;
  for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
    const code: unknown = (current as Error & { readonly code?: unknown }).code;
    if (code === QUERY_CANCELED) {
      return current.message.startsWith(STATEMENT_TIMEOUT_MESSAGE) ? 'statement' : null;
    }
    if (code === IDLE_IN_TRANSACTION_TIMEOUT) {
      return 'idle';
    }
    current = current.cause;
  }
  return null;
}
