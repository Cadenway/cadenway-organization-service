import { TransactionConnectionLostError } from '@cadenway/nest-common/database';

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
 * Constant LEASE_TRIGGER
 *
 * @description
 * The constraint the deferred trigger of `0014` names when it aborts a COMMIT that stores the
 * record of a keyed batch after its lease (`P0001`, `raise_exception`).
 *
 * @type {string}
 */
const LEASE_TRIGGER: string = 'invitation_batch_replays_record_within_lease';

/**
 * Function isLeaseRefusal
 *
 * @description
 * Whether an error, or one of its causes, is the abort of the deferred trigger
 * `invitation_batch_replays_record_within_lease`: the server refused the transaction, at its
 * COMMIT, because the record of a keyed batch came after its lease, and rolled it back.
 *
 * @param {unknown} error - What a statement or a COMMIT rejected with.
 * @returns {boolean} `true` for that refusal.
 */
export function isLeaseRefusal(error: unknown): boolean {
  let current: unknown = error;
  for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
    const fields = current as Error & { readonly code?: unknown; readonly constraint?: unknown };
    if (fields.code === 'P0001' && fields.constraint === LEASE_TRIGGER) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/**
 * Function timeoutCancellationOf
 *
 * @description
 * Which timeout of its transaction made the server cancel a statement, from an error or one of
 * its causes (Drizzle wraps the error of `pg`): `statement` for a `statement_timeout`, `idle`
 * for `idle_in_transaction_session_timeout`; `null` for anything else, an explicit cancel
 * included.
 *
 * A session the server ended between two statements surfaces as a generic driver error, whose
 * cause chain ends with the kit's `TransactionConnectionLostError` (`@cadenway/nest-common`
 * 0.15.0): it is `idle` only when the runner had not sent COMMIT (`before-commit`) and the error
 * the client emitted is the `25P03`; after COMMIT was sent (`commit-sent`) the outcome is unknown,
 * and nothing in the chain is read as a timeout.
 *
 * A `57014` is a statement timeout only with PostgreSQL's English message, the one signal that
 * tells it from an explicit cancel; under another `lc_messages` it matches nothing and stays
 * `null`, an internal error, never a `409`.
 *
 * @param {unknown} error - What a statement rejected with.
 * @returns {'statement' | 'idle' | null} The timeout, or `null`.
 */
export function timeoutCancellationOf(error: unknown): 'statement' | 'idle' | null {
  const loss: TransactionConnectionLostError | undefined = connectionLossOf(error);
  if (loss !== undefined) {
    return loss.phase === 'before-commit' &&
      (loss.connectionError as { readonly code?: unknown } | null | undefined)?.code ===
        IDLE_IN_TRANSACTION_TIMEOUT
      ? 'idle'
      : null;
  }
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

/**
 * Function connectionLossOf
 *
 * @description
 * The `TransactionConnectionLostError` the kit's runner appends to the cause chain of a
 * rejection when the connection was lost during the transaction, if any (the helper of the
 * README of `@cadenway/nest-common`, "Transaction runners").
 *
 * @param {unknown} error - What a transaction rejected with.
 * @returns {TransactionConnectionLostError | undefined} The loss, or `undefined`.
 */
function connectionLossOf(error: unknown): TransactionConnectionLostError | undefined {
  const seen: Set<object> = new Set<object>();
  for (
    let link: unknown = error;
    typeof link === 'object' && link !== null && !seen.has(link);
    link = 'cause' in link ? link.cause : undefined
  ) {
    if (link instanceof TransactionConnectionLostError) {
      return link;
    }
    seen.add(link);
  }
  return undefined;
}
