/**
 * Constant CANCELLATIONS
 *
 * @description
 * The SQLSTATE codes of a statement the server cancelled on a timeout of its transaction:
 * `57014` (`query_canceled`, a `statement_timeout`) and `25P03`
 * (`idle_in_transaction_session_timeout`, which ends the session).
 *
 * @type {ReadonlySet<string>}
 */
const CANCELLATIONS: ReadonlySet<string> = new Set<string>(['57014', '25P03']);

/**
 * Function isStatementCancelled
 *
 * @description
 * Whether an error, or one of its causes (Drizzle wraps the error of `pg`), is the server's
 * cancellation of a statement on a timeout of its transaction.
 *
 * @param {unknown} error - What a statement rejected with.
 * @returns {boolean} `true` for a cancellation.
 */
export function isStatementCancelled(error: unknown): boolean {
  let current: unknown = error;
  for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
    const code: unknown = (current as Error & { readonly code?: unknown }).code;
    if (typeof code === 'string' && CANCELLATIONS.has(code)) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
