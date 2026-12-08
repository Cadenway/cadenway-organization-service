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
 * Constant LEASE_TRIGGERS
 *
 * @description
 * The constraints the deferred triggers of `0014` (keyed batches) and `0024` (keyed organization
 * creations) name when they abort a COMMIT that stores a record after its lease (`P0001`,
 * `raise_exception`).
 *
 * @type {ReadonlySet<string>}
 */
const LEASE_TRIGGERS: ReadonlySet<string> = new Set<string>([
  'invitation_batch_replays_record_within_lease',
  'organization_creation_replays_record_within_lease',
]);

/**
 * Function isLeaseRefusal
 *
 * @description
 * Whether an error, or one of its causes, is the abort of a deferred lease trigger
 * (`invitation_batch_replays_record_within_lease`, `organization_creation_replays_record_within_lease`):
 * the server refused the transaction, at its COMMIT, because the record of a keyed request came
 * after its lease, and rolled it back.
 *
 * @param {unknown} error - What a statement or a COMMIT rejected with.
 * @returns {boolean} `true` for that refusal.
 */
export function isLeaseRefusal(error: unknown): boolean {
  let current: unknown = error;
  for (let depth: number = 0; depth < 5 && current instanceof Error; depth += 1) {
    const fields = current as Error & { readonly code?: unknown; readonly constraint?: unknown };
    if (
      fields.code === 'P0001' &&
      typeof fields.constraint === 'string' &&
      LEASE_TRIGGERS.has(fields.constraint)
    ) {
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
 * A session the server ended surfaces in either order: the query in flight rejected with the
 * `25P03` itself, the kit's `TransactionConnectionLostError` (`@cadenway/nest-common` 0.15.0)
 * appended for the generic disconnect that follows; or a generic driver error, the loss carrying
 * the emitted `25P03` as its `connectionError`. After COMMIT was sent (`commit-sent`) the outcome
 * is unknown and nothing in the chain is read as a timeout; otherwise the whole chain is read, the
 * original error first, then the loss and the error the client emitted.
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
  if (loss?.phase === 'commit-sent') {
    // COMMIT was sent: whatever the chain holds, the outcome is unknown.
    return null;
  }
  // The original error of the query first (pg rejects a query in flight with the very `25P03` it
  // receives, then emits a generic disconnect, which the kit appends as the loss), then, down the
  // chain, the loss and the error the client emitted.
  const seen: Set<object> = new Set<object>();
  for (
    let link: unknown = error;
    typeof link === 'object' && link !== null && !seen.has(link);
    link = 'cause' in link ? link.cause : undefined
  ) {
    seen.add(link);
    const timeout: 'statement' | 'idle' | null | undefined = timeoutOfLink(link);
    if (timeout !== undefined) {
      return timeout;
    }
  }
  // The emitted error is the loss's cause unless the chain already held it; read it either way.
  return loss === undefined ? null : (timeoutOfLink(loss.connectionError) ?? null);
}

/**
 * Function timeoutOfLink
 *
 * @description
 * What one link of a cause chain says of a timeout: `statement` for a `57014` with PostgreSQL's
 * statement-timeout message, `null` for another `57014` (an explicit cancel, or a message in
 * another language), `idle` for a `25P03`, `undefined` when it says nothing.
 *
 * @param {unknown} link - One error of the chain.
 * @returns {'statement' | 'idle' | null | undefined} What it says.
 */
function timeoutOfLink(link: unknown): 'statement' | 'idle' | null | undefined {
  if (typeof link !== 'object' || link === null) {
    return undefined;
  }
  const code: unknown = (link as { readonly code?: unknown }).code;
  if (code === QUERY_CANCELED) {
    const message: unknown = (link as { readonly message?: unknown }).message;
    return typeof message === 'string' && message.startsWith(STATEMENT_TIMEOUT_MESSAGE)
      ? 'statement'
      : null;
  }
  return code === IDLE_IN_TRANSACTION_TIMEOUT ? 'idle' : undefined;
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
export function connectionLossOf(error: unknown): TransactionConnectionLostError | undefined {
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
