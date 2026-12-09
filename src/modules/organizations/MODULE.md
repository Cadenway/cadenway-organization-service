# Organizations

## Purpose

Organizations and who belongs to them, for P2b of the plan and the account changes of P2c and
P2c-2:

- organizations: profile ("Profil de l'organisation": name, address slug, description, website,
  default language and logo), the effective plan projected from Billing, the answers of the creation form
  and the owner;
- members: one membership per account and organization with its role (`owner`, `admin`, `member`,
  `guest`), kept after a removal with its last version;
- invitations: an address invited with a role, valid 7 days, resent at most once an hour, revoked,
  accepted or refused, and the ledger of the invitation emails that holds each organization to 100
  of them in any 24 hours;
- the user directory: the name, the address and its verification, and whether two-step
  verification is on, of every account of identity-service, projected from its events, to show the
  members ("Two-step" for the owner and the admins) and match the invitations; a deleted account
  loses its memberships and stays in the directory as a former member, without name, address or
  two-step verification;
- the audit log ("Journal d'audit"): the entries of the actions of this service, recorded in the
  transaction of the action, and of the facts of billing-service, kept 90 days or 2 years on
  `enterprise`, read and exported as CSV by the owner and the admins;
- the reusable invitation link ("Lien d'invitation", B12a): at most one per organization, granting
  `member` for 1, 7 or 30 days, optionally kept to one address domain, its token sealed at rest,
  and the join with it;
- the transfer of ownership (B12b): at most one pending per organization, valid 7 days, from the
  owner to an admin or a member, accepted, declined, cancelled or replaced; its acceptance is the
  only change that gives or takes the role `owner`;
- the deletion of an organization (B12): scheduled by the owner 30 days ahead, cutting every
  access at once, cancellable by the owner until `deleteAt`, then carried out by a job that writes
  the tombstone, appends `organization.deleted.v1` and erases the rows of the organization.

One module, five areas: the creation writes an organization, its owner and its invitations in one
transaction, an acceptance writes an invitation and a membership, and the member list sorts and
searches by the names of the directory in one query, and every audited action records its entry in
its own transaction; separate modules could not join their tables nor share those transactions. It does not own the current organization of a session, the personal API tokens or the
copy of the memberships that introspection reads (identity-service), the scopes and the rate
limit (api-gateway), nor the invitation email (notification-service, from `invitation.issued.v1`).
Verified domains and auto-join are later phases.

## Public entry points

| Entry point | Consumers |
| ----------- | --------- |
| None        | None      |

`organizations.module.ts` registers the HTTP controllers, the event and job handlers and the
providers of the module; no other module imports it.

## Owned tables

| Table                            | Key                                                                              | Organization scoping                                   |
| -------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `organizations`                  | `id`, unique `slug`                                                              | Policy on `id` (the organization itself), forced       |
| `members`                        | `id`; one active per (`organization_id`, `user_id`)                              | `organization_id`, policy forced                       |
| `invitations`                    | `id`; one pending per (`organization_id`, `email`)                               | `organization_id`, policy forced                       |
| `organization_logo_reservations` | (`organization_id`, `upload_id`), replay key scoped to organization and uploader | `organization_id`, policy forced                       |
| `organization_seat_entitlements` | `organization_id`, one versioned Billing seat projection                         | `organization_id`, policy forced                       |
| `invitation_emails`              | `id`; one row per invitation email sent                                          | `organization_id`, policy forced                       |
| `invitation_sender_emails`       | `id`; one row per email, with a sender ID and timestamp only                     | `sender_id`, policy forced                             |
| `invitation_batch_replays`       | (`organization_id`, `actor_user_id`, `key_digest`), one per scoped batch key     | `organization_id`, policy forced                       |
| `organization_creation_replays`  | (`actor_user_id`, `key_digest`), one per keyed creation of an actor              | System access only, policy forced                      |
| `directory_users`                | `user_id`, the id identity-service gave the account                              | None: an account belongs to no organization, no policy |
| `audit_entries`                  | `id` (UUID v7); one per (`organization_id`, `source_event_id`) of a fact         | `organization_id`, policy forced                       |
| `audit_log_states`               | `id`, always 1: when the log started, where the purge resumes                    | None: it belongs to no organization, no policy         |
| `invitation_links`               | `organization_id`, the slot; unique `link_id`, unique `token_digest`             | `organization_id`, policy forced                       |
| `request_replays`                | (`organization_id`, `actor_user_id`, `operation`, `key_digest`)                  | `organization_id`, policy forced                       |
| `ownership_transfers`            | `id` (UUID v7); one `pending` per `organization_id`                              | `organization_id`, policy forced                       |
| `organization_deletions`         | `id` (UUID v7); one `pending` per `organization_id`                              | `organization_id`, policy forced                       |
| `deleted_organizations`          | `organization_id`, the tombstone, never removed                                  | None: the organization is gone, no policy              |
| `organization_erasures`          | `organization_id`, the durable erasure work of a deleted organization            | None: the organization is gone, no policy              |

Created by `migrations/0001_organizations_members_invitations.sql` and
`migrations/0002_invitation_emails.sql`, with the `FORCE ROW LEVEL SECURITY` statements added by
hand; `migrations/0003_directory_former_members.sql` adds `directory_users.deleted` (default
`false`) and the check that a deleted entry keeps no name, search key nor address;
`migrations/0004_directory_two_step_verification.sql` adds
`directory_users.two_step_verification_enabled` (default `false`) and
`two_step_verification_version` (default `0`, checked not negative). No check ties the flag to
`deleted`: a replica of the previous release deletes an account without knowing the column, and
must not fail on it. One owner at most per organization (partial unique index). `user_id` and
`invited_by_user_id` name accounts of identity-service without a foreign key; the foreign keys
stay inside the module. `name_key` columns hold `searchKeyOf` of the names, the sort and search
key. The application role `organization_app` reads and writes the rows and runs no DDL.

`invitation_emails` is the ledger of the daily allowance of invitation emails: one row per issue
(batch or creation) and per resend, with the organization, the invitation and the instant, never
the address. A resend overwrites `invitations.sent_at`, so that column cannot count the emails. A
row is written once and never changed, so it has no `version` nor `updated_at`. Each batch or
resend of an organization deletes its rows sent 24 hours ago or more, under the lock of the check:
the table holds 100 rows at most per organization, and no job purges it, so an organization that
stops inviting keeps its last rows. Their foreign keys are `no action`: the deletion of an
organization or of an invitation, a later phase, deletes its ledger rows first.

`migrations/0008_invitation_sender_budget.sql` adds the account-scoped ledger. It records the
verified account that actually sent each email, including a resend by a different administrator.
The account's next send drops expired rows under its transaction lock. The tenant ledger retains
its existing semantics and earlier entries. The sender ledger starts counting with the first
version that writes it, since earlier entries do not identify the sender of each email.

`migrations/0012_invitation_batch_replays.sql` adds the keys of the invitation batches sent with
an `Idempotency-Key`, one row per key: the SHA-256 digest of the key, never the key, the SHA-256
fingerprint of the canonical batch (`request_digest`: the role and the distinct addresses in
order), never the batch, and a `state`. A `reserved` row is the key taken by a batch that runs:
it carries a `lease_id` and a 30-second lease in `expires_at`, and holds no outcome. A `committed`
row is the record of the batch: the `200` outcome to replay (`outcome`) and `expires_at`, 24 hours
after the batch committed it on the database clock (`clock_timestamp()`), which the live read uses
too; the purges compare with `statement_timestamp()`, fixed for their statement, so they
range-scan the expiry indexes. A check ties the state to its columns. **`outcome` holds the
invited addresses**, the body the contract replays, until the record is purged: 24 hours, plus the
delay of the purge. A record is never changed once committed; a failed batch deletes its
reservation, and an expired one is purged or taken over. Two purges delete expired rows, leases
included, both bounded: each
delete selects, limits and locks its candidates once in a materialized CTE, then deletes them by
primary key, since a `LIMIT` inside an `IN (subquery)` may be evaluated again by a semi-join.

- a keyed batch deletes its own key's expired record and at most 10 other expired records of its
  organization (`invitation_batch_replays_organization_expiry_index`, `skip locked`), so it never
  holds its allowance locks for a long delete;
- the system job `organization.purge-invitation-batch-replays` runs each minute, whatever the
  tenants' traffic: bounded deletes of at most 500 expired records of any organization
  (`invitation_batch_replays_expiry_index`, oldest first, `skip locked`), each in its own system
  transaction, one after the other until one deletes fewer than 500 or 5 seconds have passed (under
  the 8 s shutdown timeout of the job runtime), measured on the monotonic clock of the process
  (`performance.now()`), so a step of the wall clock never stretches nor cuts a tick; the records
  keep the database clock for their expiry. Each call gets the absolute deadline of the tick
  (less the last 500 ms, kept for the read of the backlog) and the job's abort signal, and a tick
  starts another delete only with 250 ms left at least. The whole call races both, from the wait
  for a pooled connection to its commit or rollback. A transaction that gets its connection in
  time sets the time left plus a 1 s grace as both its `statement_timeout` and its
  `idle_in_transaction_session_timeout`, then checks the deadline and the abort once more right
  before its statement. When the deadline or the abort wins, the call answers at once and
  **destroys the connection on the client side**: the purge's system transactions run on a
  connection of the pool it can discard (`DiscardableSystemTransactions`, with the same row-level
  security settings as the kit's system runner, which gives no handle on its connection, and the
  same `cadenway.postgres.pool.acquire.duration` and `cadenway.postgres.transaction.duration`
  histograms, `kind: system`, recorded under the kit's meter since the kit does not export its
  instruments), and the discard releases it to the pool with an error, once, so the pool never
  reuses it, and destroys its socket itself, since `pg` does so on release only while a statement
  is its active query: after an `ErrorResponse` it has none until `ReadyForQuery`, the rollback
  only waits in its queue, and a graceful close never completes while the peer keeps the socket
  open. So the pending statement, a stalled commit or a queued rollback included, rejects at
  once, even on a connection stuck at the socket level that would never answer. The server rolls
  the transaction back once it notices the disconnection, and its two timeouts, a little later than
  the client's deadline so that the deadline always comes first, bound the locks it may hold until
  then.
- A tick ends in one of three ways. A delete that removes fewer than 500 rows drains the backlog. A
  deadline reached before another delete starts (fewer than 250 ms left, or a call that answers
  `null` because the deadline or the abort came before it started) ends the tick on its budget:
  it logs, at `warn`, the rows it deleted and `oldestExpiredAgeSeconds`, the backlog, and the next
  tick continues. A call cut short once started is unconfirmed: it rejects with
  `InvitationBatchReplayPurgeCutShortError`, whose `phase` is `checkout`, `setup` (the opening
  statements and the timeouts), `delete`, `commit` or `rollback` (after a failed statement) and
  `trigger` is `deadline`, `abort` or `transport`: a connection lost after the `COMMIT` was sent
  and before its answer (any failure of the commit but a `DatabaseError`, the server's refusal),
  always in `commit`, with the transport error as the `cause` of the error. In every phase but
  `commit` it made no progress; in `commit` the server may have committed without its answer
  coming back, so the log adds `committed: 'unknown'`. A commit the server answered stays a
  confirmed failure: refused, or turned into a rollback, it committed nothing and fails the tick
  as any other statement. The race of a call is settled once, by its timer, its abort or a check
  of the clock that finds the deadline first: the phase and the trigger are latched then, and the
  cleanup that follows never changes them. The tick logs them at `warn`, with `deleted`, the rows
  of the deletes it confirmed before, and the backlog (read best effort within the reserve, once
  the discarded call settled; `null` when it could not be read, a failed read included, which
  never replaces the error), and fails with that error, so the job fails and its queue retries it
  with its backoff (the defaults of `@cadenway/nest-jobs` the migrator provisions: five retries,
  30 s base delay, exponential with jitter, at most one hour), safe whatever an unconfirmed commit
  did, since the retry deletes the expired rows left; meanwhile the next minute's tick still runs.
  `@cadenway/nest-jobs` logs each failed attempt itself, at `warn` while a retry remains and at
  `error` for the last one, whose job moves to the dead-letter queue, with the name and message of
  the error only, never its properties: the message names the phase and the trigger, so an
  exhausted job makes one error-level event, and the handler's `warn` carries the fields. Any
  other failure of a delete fails the tick the same way, without that report.
- At most one purge call per process is in flight: the store keeps the call it gave up on until
  it settles, which the discard makes immediate, and a later call waits for it, up to its own
  deadline, without checking out a connection, while a tick (or its retry) that finds it still
  running skips at once and logs `skippedTicks` at `warn`, so a stalled connection is never joined
  by another one. That skip is a fallback: only a call still waiting for a pooled connection
  outlives its discard, until the pool hands it one (it gives it back unused) or its 5 s
  connection timeout ends the wait; the next tick then runs. A keyed batch stores a record even
  when it sends nothing, so the email allowance does not bound how many records expire.

The migration is additive: the previous release never reads the table, and a rollback keeps it
(see "Rollout and rollback of idempotent batches").

`migrations/0013_invitation_batch_reservation_index.sql` adds the partial index
`invitation_batch_replays_reservation_index` on (`organization_id`, `expires_at`) of the
`reserved` rows only, which the replay record budget counts and reclaims. As `0010` does for the
outbox lease expiry index, the file holds no statement: the schema and the snapshot declare the
index, and `src/migrate.ts` builds it once the Drizzle transaction commits, on the same migrator
session (`finishInvitationBatchReservationIndex`), with `create index concurrently if not
exists`, so the writes of the table never wait on the build. A valid index is kept; an invalid
one of the expected definition, which an interrupted build leaves, is dropped concurrently and
built again; another definition under the name stops the migration
(`tests/invitation-batch-reservation-index-migration.int-spec.ts`). Additive: the previous release
ignores it, and a rollback keeps it.

`migrations/0014_invitation_batch_record_within_lease.sql` adds the deferred constraint trigger
`invitation_batch_replays_record_within_lease` (`AFTER UPDATE`, `DEFERRABLE INITIALLY DEFERRED`,
only for a row turning from `reserved` to `committed`) and its function
`require_invitation_batch_record_within_lease`: at the COMMIT of the transaction that wrote a
record, it raises `P0001` with that constraint name when the transaction opted in
(`cadenway.invitation_batch_lease_enforced` set to `on` for it, which `bound` does) and
`clock_timestamp()` is past the lease as the reservation committed it (`OLD.expires_at`) less the
commit margin, which aborts the whole transaction. The margin is the trigger's argument, in
seconds, and must equal `INVITATION_BATCH_COMMIT_MARGIN_MS`;
`tests/invitation-batch-record-within-lease-migration.int-spec.ts` reads it back from
`pg_trigger` and compares, so a change of the constant without a migration fails. Opt-in, because
the migration runs before the release starts and stays after a rollback: a replica of an earlier
release never sets the setting, so during a rolling upgrade or after a rollback it commits its
records as it always did, late ones included, and the trigger checks only the writers that know
the deadline (the migration test checks both). A rollback keeps the trigger.

`migrations/0015_member_user_organization_index.sql` replaces the partial index
`members_user_active_index` (`user_id`) of the active members with
`members_user_organization_active_index` (`user_id`, `organization_id`, `id`), still where
`removed_at is null`. The memberships of an account for Realtime filter on the account and seek and
order on the organization: the new index starts each page at the cursor's organization and reads
`limit + 1` entries in order, from the index alone once the pages are all-visible, with no sort.
Like `0013`, the file holds no statement: `src/migrate.ts` builds the new index concurrently
(`finishMemberUserOrganizationIndex`, the same idempotent build as `0013`), and only once it is
valid drops the older one with `drop index concurrently if exists`. Since `if not exists` skips
the build when an index of that name appeared after the catalog read, the catalog is read again
after the build: anything but the expected definition, valid, stops the migration and keeps the
older index. Each concurrent statement first waits for a lock on `members` under the migrator's
`lock_timeout` (5 s): a wait that reaches it (`55P03`, a long transaction on the table) runs the
whole step again, catalog read included, after 1, 2, 4 then 8 seconds, five attempts in all, each
retry logged (`retryOnLockTimeout`, which the finalizations of `0010` and `0013` share). The fifth
timeout keeps the older index and ends the migrator with exit code `75`, transient: running the
migrator again for the same revision finishes it. The GitOps agent of cadenway-ops does not keep
`75` apart yet (a pending cadenway-ops change will); until then a `75` fails the commit like any
error and is recovered by hand (`docs/development.md`, Migrations). Any other error ends the
migrator with `1`. The older index cannot stay:
the row-level security predicate makes the planner expect a few rows per account, so with both
present it kept scanning and sorting every active membership of the account for the first page.
Every query that used it (an equality on `user_id` of the active rows: the organizations of an
account, the removal of a deleted account and the owned organizations of the deletion reservation)
can use the new one, whose leading column and predicate are the same, so a rollback runs the
previous release unchanged on it (`tests/member-user-organization-index-migration.int-spec.ts`). The planner still
prefers a bitmap scan and a sort for the first page while most pages of the table are not
all-visible, as after a bulk load, until autovacuum catches up.

Residual risk: the recheck and the drop are two statements, each under its own table lock, so a
session that changes `members_user_organization_active_index` between them could leave `members`
without a valid account index. The migrators serialize on the session advisory locks
`organization-service:migrations` and `organization-service:members_user_organization_active_index`
(`select pg_advisory_lock(hashtextextended('<key>', 0))`); manual maintenance of these indexes (a
reindex, a drop, a rebuild) must hold both for its whole duration, and nothing stops a session that
ignores them.

`0005_organization_logo` adds the nullable opaque `organizations.logo_id`, an independent
`logo_generation` and tenant-owned upload reservations. A reservation binds the uploader,
declaration and generation for up to five minutes. Its optional 24-hour replay record holds a
digest of the key. Storage owns the bytes and signed transfers.

`0006_billing_membership_index` adds `(organization_id, id)` for a bounded snapshot that includes
removed memberships. The Billing reader returns member IDs and source versions with the role of
active memberships. The Notification reader returns current owner and administrator user IDs
from the existing active-member index. Their HTTP adapters use the published service contracts.

`0007_organization_seat_entitlements` adds the seat projection. An absent row represents Free
version zero and five seats, so existing organizations need no backfill. The expansion leaves the
previous application working. Deploy the migration before new replicas and keep the table during
rollback. Plan fields on existing organization responses retain their current source.

`migrations/0016_audit_log.sql` adds `audit_entries`, with its `FORCE ROW LEVEL SECURITY` added by
hand, and `audit_log_states`, whose single row, inserted by hand at the end of the migration, keeps
when the log started (the cutoff of the Billing facts) and where the next run of the purge resumes. A row of `audit_entries` is written once
and never changed, except for the names `user.deleted.v1` clears, so it has no `version` nor
`updated_at`; `occurred_at` defaults to `clock_timestamp()`, and the account ids of a user actor
and of `details.previousOwnerUserId` are checked lower-cased UUIDs. `category`, `action`, `actor_type` and `target_type` are
checked against the values of `components/audit-log.yaml`, the invitation link and transfer of
ownership actions included, so the phases that record them need no migration; `details` is a JSON
object. `target_user_id` is the account of a member target, which the contract never answers, kept
to find the entries of a deleted account; `source_event_id` is the event id of a fact of
billing-service, unique per organization. Indexes: (`organization_id`, `occurred_at`, `id`) for the
newest-first pages, the period filter and the purge of an organization; (`organization_id`,
`actor_id`, `occurred_at`, `id`) for the actor filter; (`organization_id`, `category`,
`occurred_at`, `id`) for the category filter; three partial indexes on `actor_id` (user
actors), `target_user_id` and `details ->> 'previousOwnerUserId'` for the forgetting of a deleted
account across organizations. The table is new and empty, so the indexes are built in the migration
transaction. Additive: the previous release never reads it, and a rollback keeps it (its entries
then miss the actions the previous release does not record). The foreign key to `organizations` is
`no action`: the deletion of an organization, a later phase, deletes its entries first.

`migrations/0017_invitation_links.sql` adds two tables, with their `FORCE ROW LEVEL SECURITY` added
by hand:

- `invitation_links`, the invitation link slot of an organization, created on its first use
  (`insert … on conflict do nothing`), so no backfill and no change to the creation of an
  organization: every write of the link and every acceptance lock it `FOR UPDATE` first. The
  current link lives in the same row; a disabled slot keeps its row with every link column `null`
  (a check ties them: all null, or all set but the domain). `link_id` comes from `uuidv7()` at each
  creation and regeneration. The token is never stored in clear: `token_digest` is its
  HMAC-SHA-256 (unique, the cross-organization lookup of the inspection and the acceptance),
  `sealed_token` its AES-256-GCM encryption, opened only to answer the owner and the admins. Both
  keys derive (HKDF-SHA-256) from `INVITATION_LINK_SECRET`.
- `request_replays`, the records of the keyed writes whose retry must not run again: one per
  organization, acting user, operation (`invitation-link.create`, `invitation-link.regenerate`,
  `ownership-transfer.request`) and SHA-256 digest of the key, with the digest of the canonical
  request, the id of the link or the transfer the answer named and the answer itself (sealed for
  the link, since it holds the token). Live 24 hours on `clock_timestamp()` from its insert; the
  system job `organization.purge-request-replays` deletes the expired ones every ten minutes, in
  batches of 1,000 until none is left or 60 seconds have passed.

Additive: the previous release never reads them, and a rollback keeps them (see Invitation link).

`migrations/0019_request_replays_recent_index.sql` adds `(organization_id, operation, created_at)`
on `request_replays`, which counts the fresh keyed writes of the last hour (see Keyed write
allowance). The table is new in this release and empty when the migration runs, so the index is
built in the migration transaction. Additive.

`migrations/0018_ownership_transfers.sql` adds `ownership_transfers`, with its
`FORCE ROW LEVEL SECURITY` added by hand: one row per transfer, kept after its end, with both
parties (`from_*` the owner who asked, `to_*` the proposed owner, memberships by foreign key to
`members`, whose rows are never deleted), the versions of both memberships the transfer was made
against (`from_member_version`, `to_member_version`), `status` (`pending`, `accepted`, `declined`,
`cancelled`, and `expired` only once a newer request superseded an expired one), `reason` for a
cancellation (`cancelled`, `replaced`, `recipient-ineligible`, checked against the status),
`answered_at` for an end, and `version` (1, then 2 at its end). A partial unique index keeps one
`pending` row per organization; `(organization_id, id)` serves the owner's read of the latest
transfer and the partial `(to_user_id, requested_at, id) where status = 'pending'` the received
list across organizations. The table is new and empty, so its indexes are built in the migration
transaction. Additive: the previous release never reads it, and a rollback keeps it (see Transfer of
ownership).

`migrations/0020_widen_seat_limit_check.sql` widens `organization_seat_entitlements_limit_check`
from 5 to 1 seat at least, the contract's minimum, so a Team seat decrease below five applies. It
sets `lock_timeout` to 5 s and locks the table first, and touches no other one, so it never
deadlocks halfway through with a live transaction; a wait past the timeout, or a deadlock all the
same, rolls the migration transaction back whole, and `src/migrate.ts` runs it again after 1, 2, 4
then 8 seconds and exits with `75` after the fifth attempt (`docs/development.md`, Migrations). The
check is added `NOT VALID`: every existing row satisfies the former, narrower one, so no scan runs
while the table is locked; new rows are checked. The previous release writes no limit below 5, and
a rollback keeps the wider check, which it never violates.

`migrations/0021_organization_deletion.sql` adds the deletion of an organization. It sets
`lock_timeout` to 5 s and locks `organizations`, `audit_entries` and `request_replays` first, in that
order (the retry of `src/migrate.ts` as for 0020), then adds to `organizations` `lifecycle`
(`active`, `deletion-scheduled`, `deleted`, default `active`), `deletion_sequence` and
`api_token_generation` (default `0`), constant defaults that rewrite nothing; widens the action
check of `audit_entries` (`organization.deletion-scheduled`, `organization.deletion-cancelled`) and
the operation check of `request_replays` (`organization-deletion.schedule`); every new or widened
check is `NOT VALID`, since every existing row satisfies it. It creates `organization_deletions`
(`FORCE ROW LEVEL SECURITY` added by hand): one row per scheduled deletion with its owner,
`scheduled_at`, `delete_at`, `status` (`pending`, `cancelled`, `completed`) and `ended_at`, a partial
unique index of one `pending` per organization, the due index `(delete_at, id)` and the owner index
`(owner_user_id, delete_at, id)`, both on `pending`; `deleted_organizations`, the tombstones,
indexed by `(deleted_at, organization_id)`; and `organization_erasures`, the erasure work with its
lease. The new tables are empty, so their indexes are built in the migration transaction.
`invitations_organization_answered_index` (`organization_id`, `id`) where `status <> 'pending'`,
which scopes the erasure of the answered and revoked invitations to their organization, is declared
there and built concurrently by `finishInvitationOrganizationIndex` in `src/migrate.ts` once the
transaction commits, without blocking the writes of `invitations`; the release before ignores it.
Additive: the previous release never reads the new columns or tables, and inserts organizations
with the defaults; a rollback keeps them (see Deletion of an organization).

`migrations/0023_member_last_activity.sql` adds to `members` the nullable `last_active_at` and
`activity_version`, without a default, so no row is rewritten, and `members_activity_check`: both
`null`, or a window and a version of 1 at least. As `0020`, it sets `lock_timeout` to 5 s and locks
`members` first (the retry of `src/migrate.ts`, exit `75` after the fifth attempt), and adds the
check `NOT VALID`, since every existing row has both `null`. No index: the consumer updates by
primary key, and the member reads already select the row. Additive: the previous release never
reads the columns, and a rollback keeps them; the migrator clears the activity a previous release
left on removed memberships on every run (see Last activity of the members, Rollback floor).

## API

From `openapi/internal/organization-service.yaml` of the installed `@cadenway/contracts`; issuer
`api-gateway`, actor `user`. "Required" routes act on the organization of the internal token in its
tenant transaction; "none" routes ignore it.

Search and Identity use two private, uncacheable routes. `GET /internal/v1/search-organizations`
requires the signing service's own system identity without an organization claim and exports only
organization IDs. It resumes within the authenticated upper bound of the first page.
`GET /internal/v1/search-membership` requires a signed user actor and organization. One tenant
snapshot returns the active membership ID, role and membership version. Task and Realtime can
call only this membership route. Identity, Task and Realtime sign it without a delegated role
or scopes.

Realtime also calls `GET /internal/v1/users/{userId}/memberships` (`@cadenway/contracts` 0.49.0)
when identity-service reports that the status message of an account changed, to relay
`member.status-message-changed.v1` to the room of each of its organizations. Only the issuer
`realtime-gateway` with its own `system` actor and no organization, role or scopes is accepted;
any other actor answers `403 auth.actor-not-allowed`, an organization claim
`403 auth.organization-not-allowed`, as for the other unscoped system routes. It answers a page of
`{ organizationId, memberId }` for the account's active memberships, at most 100, in ascending
organization ID order, each page read in one system snapshot; a removed membership is never
listed and an unknown account answers an empty last page. Its cursor is the kit's opaque cursor
bound to the list and the account: a cursor of another account or list, or whose position is not
an organization ID, answers `400 request.invalid`. A failed read answers
`503 organization.unavailable`, never a partial page, and Realtime leaves the fact for
redelivery. Every response, refusals included, sends `Cache-Control: private, no-store`.

Billing uses `GET /internal/v1/billing-organizations` with the Billing system identity and no
organization claim. `GET /internal/v1/billing-memberships` requires the Billing identity
with an organization claim and returns the active and removed member versions for that tenant.
`GET /internal/v1/billing-active-seats` uses the same scoped identity to return the current
billable count in one read. Checkout is independent of the retained membership history.
Notification uses `GET /internal/v1/quota-notification-recipients` and
`POST /internal/v1/quota-notification-recipients/lookup` with its system identity and an
organization claim. The list pages the current owners and administrators. The lookup rechecks
candidate user IDs before delivery. All four operations send `Cache-Control: private, no-store`,
including authentication errors.

The API Gateway calls `POST /internal/v1/automation-recipients/check` with a signed user and
the selected organization. One tenant statement checks the caller's current owner or admin role
and the recipient's active membership. The private, uncacheable response contains only
`{ eligible }`. Task remains responsible for the recipient's visibility and assignment eligibility
when Automation runs an action.

When seat admission is enabled, accepting an invitation that adds a billed seat and promoting
a guest share one tenant transaction lock. After acquiring the lock, the transaction reads the
current projected limit and counts active owners, admins and members. It returns
`409 organization.seat-quota-exceeded` when no seat remains. Existing active memberships keep
their roles on acceptance. Pending invitations and active guests do not take seats. A refused
mutation emits no fact.

Organization profiles, the organization's list entry and accepted invitations read the
current Billing plan from the same seat entitlement table. An organization without a projection
starts on Free. The original organization row keeps its creation plan for older images and
does not take part in these reads.

The internal `ApplySeatEntitlement` operation uses the same lock to classify a verified Billing
snapshot and apply it atomically using a one-row compare-and-set on the version classified.
It keeps the projection for identical replays and refuses older or conflicting same-version
values. Any newer snapshot applies, a lower limit included: a Team seat decrease
(`@cadenway/contracts` 0.52.0, seat quantity changes of `subscription.changed.v1`) or a return to
Free, even if the consumer missed an intervening version. A Free snapshot must be canonical: at
version zero only the legacy baseline of five seats and 2,000,000,000 bytes; at a committed
version the current Free allowance of ten seats and 5,000,000,000 bytes, or the former one, which
Billing committed before it migrated the organization. An organization without a projection keeps
the legacy baseline, Billing's version zero, until Billing commits the current Free allowance at
the next version. Existing members keep their access if the organization is over the reduced
limit; admission refuses new seats until the count falls under it.

| Route                                                                                                                            | Organization | Success                                           | Refusals                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /internal/v1/organizations`                                                                                                | None         | 201, `Location`, `ETag`                           | 400, 404 `user.not-synchronized`, 409 `organization.slug-taken`, 422 `organization.slug-invalid` or `organization.slug-reserved`                                                                                                                                                                  |
| `POST /internal/v1/organization-creations`                                                                                       | None         | 201, `Location`, `ETag`, `Idempotency-Key-Status` | As `POST /internal/v1/organizations`, recorded or replayed; 400 for a key that is not a UUIDv7; 409 `idempotency.request-in-progress`, 422 `idempotency.key-reused` or `idempotency.key-expired`, 429 `organization.keyed-creation-limit-reached`                                                 |
| `GET /internal/v1/organizations`                                                                                                 | None         | 200                                               | 400                                                                                                                                                                                                                                                                                               |
| `GET /internal/v1/organization`                                                                                                  | Required     | 200, `ETag`                                       | 404 `organization.not-found`                                                                                                                                                                                                                                                                      |
| `PATCH /internal/v1/organization`                                                                                                | Required     | 200, `ETag`                                       | 400, 403 `organization.role-forbidden`, 404, 409 `organization.slug-taken`, 412 `request.version-mismatch`, 422 `organization.slug-reserved`                                                                                                                                                      |
| `POST /internal/v1/organization/logo/uploads`                                                                                    | Required     | 201, `Location`                                   | 400, 403, 404, 409 key reuse, 422 unsupported declaration or size                                                                                                                                                                                                                                 |
| `GET /internal/v1/organization/logo/uploads/{uploadId}`                                                                          | Required     | 200                                               | 400, 403, 404, 409 expired or superseded                                                                                                                                                                                                                                                          |
| `PUT /internal/v1/organization/logo`                                                                                             | Required     | 204, `ETag`                                       | 400, 403, 404, 409 expired or superseded, 412 `request.version-mismatch`                                                                                                                                                                                                                          |
| `DELETE /internal/v1/organization/logo`                                                                                          | Required     | 204, `ETag`                                       | 400, 403, 404, 412 `request.version-mismatch`                                                                                                                                                                                                                                                     |
| `GET /internal/v1/members`                                                                                                       | Required     | 200                                               | 400, 403 `organization.role-forbidden`, 404 `organization.not-found`                                                                                                                                                                                                                              |
| `QUERY /internal/v1/members`                                                                                                     | Required     | 200                                               | 400, 403 `organization.role-forbidden`, 404 `organization.not-found`                                                                                                                                                                                                                              |
| `POST /internal/v1/member-names/lookup`                                                                                          | Required     | 200                                               | 400, 404 `organization.not-found`                                                                                                                                                                                                                                                                 |
| `GET /internal/v1/members/{memberId}`                                                                                            | Required     | 200, `ETag`                                       | 400, 403, 404 `member.not-found`                                                                                                                                                                                                                                                                  |
| `PATCH /internal/v1/members/{memberId}`                                                                                          | Required     | 200, `ETag`                                       | 400, 403, 404, 412 `request.version-mismatch`, 422 `member.owner-protected`                                                                                                                                                                                                                       |
| `DELETE /internal/v1/members/{memberId}`                                                                                         | Required     | 204                                               | 400, 403, 404, 422 `member.owner-protected`                                                                                                                                                                                                                                                       |
| `POST /internal/v1/invitations`                                                                                                  | Required     | 200                                               | 400, 403, 404 `organization.not-found`, 409 `idempotency.request-in-progress`, 422 `idempotency.key-reused`, 429 `invitation.daily-limit-reached`                                                                                                                                                 |
| `POST /internal/v1/invitation-batches`                                                                                           | Required     | 200                                               | As above; 400 also without `Idempotency-Key`, which it requires; both, with a key, 429 `invitation.keyed-batch-limit-reached`                                                                                                                                                                     |
| `GET /internal/v1/invitations`                                                                                                   | Required     | 200                                               | 400, 403, 404                                                                                                                                                                                                                                                                                     |
| `GET /internal/v1/invitations/{invitationId}`                                                                                    | Required     | 200, `no-store`, no tag                           | 400, 403, 404 `invitation.not-found` or `organization.not-found`                                                                                                                                                                                                                                  |
| `DELETE /internal/v1/invitations/{invitationId}`                                                                                 | Required     | 204                                               | 400, 403, 404 `invitation.not-found`, 409 `invitation.answered`                                                                                                                                                                                                                                   |
| `POST /internal/v1/invitations/{invitationId}/resend`                                                                            | Required     | 200, `ETag`                                       | 400, 403, 404, 409 `invitation.revoked`, `invitation.answered`, 429 `invitation.resend-throttled`, `invitation.daily-limit-reached`                                                                                                                                                               |
| `GET /internal/v1/users/{userId}/invitations`                                                                                    | None         | 200                                               | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                         |
| `GET /internal/v1/users/{userId}/memberships` (Realtime)                                                                         | None         | 200, `no-store`                                   | 400, 403 `auth.actor-not-allowed`, `auth.organization-not-allowed`, 503 `organization.unavailable`                                                                                                                                                                                                |
| `POST /internal/v1/users/{userId}/invitations/{id}/accept`                                                                       | None         | 200                                               | 400, 403 `invitation.email-mismatch`, 404 `invitation.not-found`, `user.not-found`, 409 `invitation.revoked`, `invitation.answered`, `invitation.expired`                                                                                                                                         |
| `POST /internal/v1/users/{userId}/invitations/{id}/refuse`                                                                       | None         | 204                                               | As the acceptance                                                                                                                                                                                                                                                                                 |
| `GET /internal/v1/audit-log`                                                                                                     | Required     | 200, `no-store`                                   | 400, 403 `organization.role-forbidden`, 404 `organization.not-found`                                                                                                                                                                                                                              |
| `GET /internal/v1/audit-log/export`                                                                                              | Required     | 200 `text/csv`, `no-store`                        | 400, 403, 404, 422 `audit-log.export-row-limit-reached`                                                                                                                                                                                                                                           |
| `GET /internal/v1/organization/invitation-link`                                                                                  | Required     | 200, `no-store`                                   | 400, 403 `organization.role-forbidden`, 404 `invitation-link.not-found` (a non-member included)                                                                                                                                                                                                   |
| `POST /internal/v1/organization/invitation-link`                                                                                 | Required     | 201, `Location`, `no-store`                       | 400 (`Idempotency-Key` required), 403, 404, 409 `invitation-link.replay-superseded` or `idempotency.request-in-progress`, 422 `idempotency.key-reused`, 429 `rate-limit.exceeded` (undeclared)                                                                                                    |
| `DELETE /internal/v1/organization/invitation-link`                                                                               | Required     | 204                                               | 400, 403, 404 `organization.not-found`                                                                                                                                                                                                                                                            |
| `POST /internal/v1/organization/invitation-link/regenerate`                                                                      | Required     | 200, `no-store`                                   | As the creation, but 404 `invitation-link.not-found` (no link, or a non-member)                                                                                                                                                                                                                   |
| `POST /internal/v1/invitation-links/inspection`                                                                                  | None         | 200, `no-store`                                   | 400, 404 `invitation-link.not-found`, 409 `invitation-link.expired`; actor `anonymous` or `user`                                                                                                                                                                                                  |
| `POST /internal/v1/users/{userId}/invitation-links/acceptance`                                                                   | None         | 200                                               | 400, 403 `invitation-link.email-domain-mismatch`, 404 `invitation-link.not-found`, `user.not-synchronized`, `user.not-found`, 409 `invitation-link.expired`, `organization.seat-quota-exceeded`, 503 `upstream.unavailable`                                                                       |
| `GET /internal/v1/organization/ownership-transfer` (switch)                                                                      | Required     | 200, `no-store`                                   | 400, 403 `organization.role-forbidden`, 404 `ownership-transfer.not-found` or `organization.not-found`                                                                                                                                                                                            |
| `POST /internal/v1/organization/ownership-transfer` (switch)                                                                     | Required     | 201, `Location`, `no-store`                       | 400 (`Idempotency-Key` required), 403, 404 `member.not-found`, 409 `ownership-transfer.replay-superseded` or `idempotency.request-in-progress`, 412 `request.version-mismatch`, 422 `ownership-transfer.recipient-ineligible` or `idempotency.key-reused`, 429 `rate-limit.exceeded` (undeclared) |
| `DELETE /internal/v1/organization/ownership-transfer` (switch)                                                                   | Required     | 204                                               | 400, 403, 404 `organization.not-found`                                                                                                                                                                                                                                                            |
| `GET /internal/v1/users/{userId}/ownership-transfers` (switch)                                                                   | None         | 200, `no-store`                                   | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                         |
| `POST /internal/v1/users/{userId}/ownership-transfers/{transferId}/accept` (switch)                                              | None         | 200, `no-store`                                   | 400, 404 `ownership-transfer.not-found` or `user.not-found`, 409 `ownership-transfer.not-pending`                                                                                                                                                                                                 |
| `POST /internal/v1/users/{userId}/ownership-transfers/{transferId}/decline` (switch)                                             | None         | 204                                               | As the acceptance                                                                                                                                                                                                                                                                                 |
| `GET /internal/v1/organization/deletion-impact` (deletion switch)                                                                | Required     | 200, `no-store`                                   | 400, 403 `organization.role-forbidden`, 404 `organization.not-found`                                                                                                                                                                                                                              |
| `POST /internal/v1/organization/deletion` (deletion switch)                                                                      | Required     | 202, `no-store`                                   | 400 (`Idempotency-Key` required), 403, 404, 409 `organization.deletion-scheduled`, `organization.deletion-replay-superseded` or `idempotency.request-in-progress`, 412 `request.version-mismatch`, 422 `organization.deletion-confirmation-mismatch` or `idempotency.key-reused`                  |
| `GET /internal/v1/users/{userId}/organization-deletions` (deletion switch)                                                       | None         | 200, `no-store`                                   | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                         |
| `POST /internal/v1/users/{userId}/organization-deletions/{deletionId}/cancellation` (deletion switch)                            | None         | 204                                               | 400, 404 `organization-deletion.not-found` or `user.not-found`                                                                                                                                                                                                                                    |
| `GET /internal/v1/pending-organization-deletions` and `POST /internal/v1/organization-deletion-states/lookup` (erasing services) | None         | 200, `no-store`                                   | 400 `request.invalid`, 403 `auth.actor-not-allowed`, `auth.organization-not-allowed`, 503 `organization.unavailable`                                                                                                                                                                              |
| `GET /internal/v1/deleted-organizations` (erasing services)                                                                      | None         | 200, `no-store`                                   | 400 `request.invalid` (cursor), 403 `auth.actor-not-allowed`, `auth.organization-not-allowed`, 503 `organization.unavailable`                                                                                                                                                                     |

`Member` carries `twoStepVerificationEnabled`, from the user directory, only when the actor is the
owner or an admin: in the list, the reading of a member and the answer of a change of role (which
only they make). For any other actor the field is absent from the answer, never `null` nor
`false` (`openapi/internal/organization-service.yaml`, `Member`); the gateway passes it on as is.
`lastActiveAt` (`@cadenway/contracts` 0.58.0) follows the same rule: the start of the last
five-minute window of activity of the membership, or `null` while none is recorded, for the owner
and the admins only, absent for anyone else (see Last activity of the members). The list stays
sorted by name. The member routes answer `Cache-Control: private, no-store` and never `304`; the
`ETag` stays the version of the membership (see Last activity of the members, Caching).

The member-name lookup accepts one to 5,000 account IDs for the gateway's authorized CSV export.
Every current member, including a guest, may call it. It returns only account IDs and full names
for current members of the same organization, omitting unavailable names and departed accounts.
The actor membership and names are read in one tenant snapshot.

The organization profile includes the current opaque `logoId`. Logo reservation and owner
mutation responses use `Cache-Control: no-store`, including malformed bodies and guard refusals.
The gateway asks Storage to prepare a pending upload before publication. A committed retry
returns the current profile ETag without reactivating the reservation's earlier asset.

Every route also answers the 401 and 403 of the internal token guard. The titles are the English
reason phrases the internal contract gives; the gateway answers the English titles of the public specs. A 429 carries
`Retry-After`, the seconds until `details.resendAvailableAt` or `details.nextAvailableAt`, rounded
up and 1 at least. The gateway relays the two 429 codes only once it lists them: it must ship them
in the same deployment as this module or before, otherwise they reach the browser as 503.

`429 invitation.keyed-batch-limit-reached` (`@cadenway/contracts` 0.47.0, `KeyedInvitationBatchLimited`)
answers a keyed batch on either invitation route when the replay record budget of the organization
is used up (see Invariants), with `details.nextAvailableAt` only and the same `Retry-After`. The
gateway must list it before this release reaches an environment, as for the two other 429 codes:
deploy the gateway release with Cadenway/cadenway-api-gateway#60, which relays it, first.
The budget is enforced only while `INVITATION_BATCH_BUDGET_ENFORCED` is `true` (default `false`,
in `.env.example` and `deploy/compose.yaml`): off, keyed batches take no budget lock, count
nothing and never answer this code, exactly as before the budget. Enable it only once every
serving gateway relays the code, since an older gateway turns it into a `503`, and once no
replica of a release older than the lease deadline serves writes (see Decisions); disable it
before rolling the gateway, or this service below that release, back.

### Rollout and rollback of idempotent batches

A release before this one ignores `Idempotency-Key` on `POST /internal/v1/invitations`: behind it,
a retried keyed batch would run again, send its emails again, charge the allowances again, and
could invite again an address whose invitation was revoked meanwhile. So keyed batches have a route
of their own (`@cadenway/contracts` 0.46.0), `POST /internal/v1/invitation-batches`, which requires
the key and which only a release that replays serves:

- the gateway sends `POST /v1/invitations` with `Idempotency-Key` to
  `POST /internal/v1/invitation-batches`, and without the key to `POST /internal/v1/invitations`;
- a `404` from the keyed route whose code is not `organization.not-found` means the replica that
  answered has no replay support (a previous release has no such route): the gateway answers
  `503 upstream.unavailable` (`details.service`: `organization-service`) with `Retry-After`, and
  the client retries the same key later, never as a fresh batch;
- both routes share one key namespace, the same replay records and the same reservation,
  scoped to the organization, the actor and the invitation of members, never to a route: a key
  used on `POST /internal/v1/invitations` before the gateway moved replays, conflicts or waits on
  the keyed route for its whole replay window, and the reverse. The former route keeps accepting
  the optional key with the same behavior.

1. Deploy this release (migration `0012` first, as every migration) in the environment.
2. Then the gateway may send keyed batches to the keyed route and expose
   `GET /v1/invitations/{invitationId}`; a replica of the previous release still running during
   the rollout answers the keyed route `404`, which becomes the retryable `503`.
3. To roll this service back below this release, roll it back: the previous release answers the
   keyed route `404` by construction, so keyed requests get the retryable `503` while it runs,
   and requests without the key keep working. Keep `invitation_batch_replays`: the previous
   release never reads it. Rolling forward again restores the replays of the records still live;
   no keyed batch ran in between.
4. Once no replica of this release runs (a replica that starts registers the schedule again),
   clean up what the previous release leaves behind, since it has no purge worker:
   - remove the persisted schedule of `organization.purge-invitation-batch-replays`, which would
     otherwise create a job every minute that nobody consumes. The kit offers it as
     `JobScheduler.unschedule('organization.purge-invitation-batch-replays', { key: 'minutely' })`
     only, with no command line, and the previous release does not call it; run its exact
     statement as `organization_migrator`, which owns the `pgboss` schema:

     ```sql
     DELETE FROM pgboss.schedule
     WHERE name = 'organization.purge-invitation-batch-replays' AND COALESCE(key, '') = 'minutely';
     ```

   - delete the expired replay records, which hold invited addresses, as `organization_migrator`
     under the system access of the row-level security policy. The statement never touches a live
     record; run it once right after the rollback and again 24 hours later, when every record
     written before the rollback has expired (the table then stays empty, since the previous
     release writes none):

     ```sql
     BEGIN;
     SELECT set_config('app.system_access', 'on', true);
     DELETE FROM invitation_batch_replays WHERE expires_at < clock_timestamp();
     COMMIT;
     ```

   Both statements are idempotent. The provisioned queue may stay: without its schedule it gets no
   new job. Rolling forward again needs neither undone: the new replicas register the schedule at
   start-up.

A previous release also answers `getInvitation` `404` (`invitation.not-found` is not its code
there, the route does not exist): the gateway exposes `GET /v1/invitations/{invitationId}` once
this release runs in the environment.

### Keyed creation of organizations

`POST /internal/v1/organization-creations` (`createOrganizationKeyedInternal`, `@cadenway/contracts`
0.68.0) creates an organization under an `Idempotency-Key` the actor chose, a UUIDv7, with the
creation of `POST /internal/v1/organizations`, which stays unchanged. For each actor and key, in
order: a key that is not a UUIDv7, or a body the contract or the domain refuses, answers `400`
without `Idempotency-Key-Status`; a live record replays its status and body (`replayed`) to the
same body, a `429 invitation.daily-limit-reached` with `Retry-After` computed again from
`details.nextAvailableAt`, and answers `422 idempotency.key-reused` (`refused`) to another; a
running creation of the key answers `409 idempotency.request-in-progress` (`refused`); a fresh key
issued more than one hour before or more than five minutes after the request answers
`422 idempotency.key-expired` (`refused`); a fresh key over the replay record budget answers
`429 organization.keyed-creation-limit-reached` with `details.nextAvailableAt` and `Retry-After`
(`refused`). Otherwise the creation runs and its final answer is recorded with it: `201`
(`recorded`), or `404 user.not-synchronized`, `409 organization.slug-taken`,
`422 organization.slug-invalid` or `organization.slug-reserved`, `429 invitation.daily-limit-reached`
(`refused`). Keys that hold a record or a reservation are always answered, whatever the budget.

`migrations/0024_organization_creation_replays.sql` creates `organization_creation_replays`, keyed
by the actor and the SHA-256 digest of the key, with the digest of the canonical form, the state
(`reserved` with a lease, or `committed` with the answer as JSON), its expiry and three indexes
(by actor and expiry, by expiry for the purge, and the partial index of the reservations), plus the
deferred trigger `organization_creation_replays_record_within_lease`. The table belongs to no
organization, and its records hold the invited addresses of every actor: `migrations/0025_organization_creation_replays_rls.sql`
enables and forces row-level security with the single policy
`organization_creation_replays_system_isolation`, which admits only the system transactions of the
kit (`app.system_access`), where the keyed creation and its purge run; a tenant transaction, or a
session without system access, reads and changes none. Every statement still names its actor. The
system job `organization.purge-organization-creation-replays` runs every ten minutes in UTC and
deletes, in system transactions of at most 1,000 rows (`organization_creation_replays_expiry_index`,
oldest first, `skip locked`), the records past their 24 hours and the reservations past their lease.
Each transaction is discardable, as for the invitation batch replays: given up on at the job's
60-second deadline or at its abort, it destroys its own connection on the client side, and its
`statement_timeout` and `idle_in_transaction_session_timeout` (the time left plus one second) end it
on the server side too; the tick then fails with `OrganizationCreationReplayPurgeCutShortError`.

Rollout and rollback. Both migrations are expand only: a new table, its function, its trigger and
its policy, which no previous release reads or writes. A previous release has no such route and answers it
`404`, so the gateway may call it only once this release runs in the environment. To roll this
service back below this release, roll it back: keyed creations get `404` while it runs, creations
without a key keep working, and the table may stay (rolling forward again replays the records still
live). Once no replica of this release runs, remove what the previous release leaves behind, as
`organization_migrator`; each statement is idempotent:

```sql
DELETE FROM pgboss.schedule
WHERE name = 'organization.purge-organization-creation-replays'
  AND COALESCE(key, '') = 'every-ten-minutes';
DELETE FROM organization_creation_replays WHERE expires_at < clock_timestamp();
```

Run the second statement again 24 hours later. To remove the schema of `0025` and `0024` for good
(never while a release that serves the route runs), drop it in reverse:

```sql
DROP POLICY IF EXISTS organization_creation_replays_system_isolation
  ON organization_creation_replays;
DROP TRIGGER IF EXISTS organization_creation_replays_record_within_lease
  ON organization_creation_replays;
DROP FUNCTION IF EXISTS require_organization_creation_record_within_lease();
DROP TABLE IF EXISTS organization_creation_replays;
```

### Invitation link

The invitation link routes (`@cadenway/contracts` 0.51.0, "Invitation link" and "Invitation link
retries" of `openapi/internal/organization-service.yaml`) are served only on a replica with
`INVITATION_LINK_SECRET` (32 bytes, base64url, the same on every replica): without it,
`InvitationLinksServedGuard` answers the `404 http.not-found` of an unserved route before the
validation, which the gateway answers `503 upstream.unavailable`, as for a release without them.
The key cannot change without making every current link unknown (its digest) and unreadable (its
sealed token). **Key rotation**: replace `INVITATION_LINK_SECRET` on every replica at once; every
current token then stops working (`404 invitation-link.not-found` at the inspection and the
acceptance), the reading answers `404 invitation-link.not-found` for a link sealed with the retired
key (a `warn` is logged once per process, without the value), and a replay record sealed with it
answers `409 invitation-link.replay-superseded`. The owners and the admins then create or
regenerate their links, which seals them with the new key; no data migration is needed.

- **Non-member**: the reading and the regeneration answer an actor without an active membership
  `404 invitation-link.not-found`, the code both routes declare for a missing link, never the
  undeclared `organization.not-found`.
- **Reading** (`GetInvitationLink`): the owner and the admins, the link expired or not, its token
  opened, `createdBy.name` read from the directory (`null` for a deleted account). The role of the
  actor and the link come from one tenant `REPEATABLE READ READ ONLY` snapshot, so a demotion and a
  rotation that commit while the read runs are seen together or not at all: never the new token to
  a former admin (`tests/invitation-link.int-spec.ts` interleaves them).
- **Creation and regeneration** (`rotateInvitationLink`), in the order of "Invitation link
  retries": first the transaction advisory lock of the scoped key (`RequestReplayRepository.lockKey`,
  tried once, never waited for), so a retry while the request of its key still runs answers
  `409 idempotency.request-in-progress` at once, without holding a pooled connection, and replays
  on a later try; any other contention (another rotation, a disabling, a join on the slot) is
  waited for, never answered as in progress. Then the actor's directory entry for the audit names, then the actor's active membership in
  share mode and its owner or admin role (`403`, or `404 organization.not-found`), so a request
  whose authorization no longer holds answers as a fresh one would; then the lock of the slot;
  under it the live record of the key: another canonical request (`[role, validityDays,
allowedEmailDomain]` for a creation, `{}` for a regeneration) answers `422 idempotency.key-reused`,
  a record whose link is still the current one replays its sealed answer byte for byte (`201` or
  `200`, its token included), any other `409 invitation-link.replay-superseded` with
  `details.invitationLinkId`. A fresh request writes the new link (a new id and token, the previous
  token ends in the same statement), its audit entry and its replay record in one transaction, its
  creation instant read once the slot is held, within the keyed write allowance below. Only a `201`
  or `200` is recorded.
- **Keyed write allowance** (`assertFreshKeyedWriteAvailable`): a fresh keyed write (a creation, a
  regeneration or a transfer request that would record a new replay) is refused once its
  organization recorded 60 of that operation in the last hour on the database clock, with
  `429 rate-limit.exceeded`, `details.nextAvailableAt` and `Retry-After`; a retry of a recorded
  key still replays or is refused as before, never by the allowance. It bounds the records one organization adds
  between two purges. The contract does not declare this `429` on these routes yet, so the
  gateway answers it as an undeclared error until `@cadenway/contracts` adds it.
- **Disabling**: the same authorization, then the slot lock; a slot already empty records nothing.
- **Inspection** (`InspectInvitationLink`): a token that is not 22 to 64 characters of
  `[A-Za-z0-9_-]` answers `404` without a lookup; otherwise its digest is looked up in one read-only
  system transaction, then the link must work (`409 invitation-link.expired` with
  `details.expiresAt`) before the organization is read (`memberCount` counts the seats).
- **Acceptance** (`AcceptInvitationLink`): the account of the path, the form of the token and the
  digest lookup (a read-only system transaction that only locates the organization), then, when
  the link is kept to a domain, the version of the address the directory holds, then the current
  verified address from Identity, both outside any transaction (`503 upstream.unavailable` when
  Identity cannot answer). In the tenant transaction of that organization
  (`runInOrganizationOfLink`, built from the located row): the actor's directory entry in share mode
  first and the account-deletion fence (`404 invitation-link.not-found` for a reserved account, as
  an invitation answers `invitation.not-found`); for a domain, the version of the address under
  that lock must be the one read before the lookup: an email change the directory applied in
  between runs the join again from a fresh lookup (`StaleLockSetError`, three attempts), so
  Identity's answer is judged only while no newer change has reached this service. Then the slot
  lock, under which the current link must be the one located (`404` once disabled, replaced or
  regenerated); the seat admission lock when seat admission is on and the account admission lock;
  then, at the instant read once they are all held (however long the join waited for them), the
  link must work (`409`) and be open to the domain of the address, compared without regard to case, subdomains excluded (`403
invitation-link.email-domain-mismatch` with `details.allowedEmailDomain`, also without an
  address); an active member gets `200` with that membership and nothing changes; an actor missing
  from the directory answers `404 user.not-synchronized`; with seat admission on, a seat must
  remain under the seat admission lock (`409 organization.seat-quota-exceeded`). The active
  membership is looked for under the account admission lock
  (`MemberRepository.lockAccountAdmission`, a transaction advisory lock on the organization and the
  account, after the seat lock), which the acceptance of an invitation takes too: a join by link and
  an invitation accepted at once by the same account create one membership and one
  `member.joined.v1`, and the second answers that membership. The membership
  (`invitation_id` null), `member.joined.v1` with `invitationId: null` and `invitationLinkId`, and
  the `member.joined` audit entry commit together. A person removed earlier joins again with a new
  membership.
- **Never logged, never in an event or the audit log**: the token. The audit log names the link by
  its id; the replay record of a rotation is sealed like the token.

Rollout: additive, no flag beyond the key. Configure `INVITATION_LINK_SECRET` in cadenway-ops
(`ORGANIZATION_INVITATION_LINK_SECRET` of `deploy/compose.yaml`) on every replica at once; the
gateway (Cadenway/cadenway-api-gateway#66) already answers `503` while it is not served. Rolling
back below this release keeps both tables; the previous release answers the routes `404`
(`503` at the gateway), and its replicas leave the persisted schedule of
`organization.purge-request-replays` without a worker, which an operator may remove as
`organization_migrator`:
`DELETE FROM pgboss.schedule WHERE name = 'organization.purge-request-replays';`. Records the
purge did not reach then keep their sealed answers until this release runs again.

### Transfer of ownership

The transfer routes (`@cadenway/contracts` 0.51.0, "Transfer of ownership" of
`openapi/internal/organization-service.yaml` and `openapi/public/organizations.yaml`) are served
only while `OWNERSHIP_TRANSFERS_ENABLED` is `true` (default `false`, in `.env.example` and
`deploy/compose.yaml`): off, `OwnershipTransfersServedGuard` answers the `404 http.not-found` of an
unserved route before the validation, which the gateway (Cadenway/cadenway-api-gateway#66) answers
`503 upstream.unavailable` with `details.service: organization-service`. **Turn it on only once
identity-service, task-service and realtime-gateway consume
`organization.ownership-transferred.v1` in the environment**, as the contract requires, so that no
copy of the roles misses a change; nothing here can check it. The cancellations a removal, a change
to `guest` or a deleted account make run whatever the switch, and find nothing while it was never on.

**Membership versions.** A transfer keeps the versions of the two memberships it was made against
(`from_member_version`, `to_member_version`). This release cancels it when its recipient is
removed or made a guest, and makes it follow a change of the recipient between admin and member,
which the contract keeps it through; nothing else changes the owner's membership. Its acceptance
requires, under the locks, the owner's membership still the owner at that version and the
recipient's an admin or a member at the version it follows. A release without transfers (an older
one, after a rollback) changes and removes members without cancelling or following them, and a
member made a guest and back keeps the membership id; any such change moves a version, so the
acceptance then cancels the transfer (`reason: recipient-ineligible`, by the system, with its event
and audit entry) and answers `409 ownership-transfer.not-pending` with `details.status: cancelled`.
No switch state is kept, and no replica's configuration closes other offers.

- **Reading** (`GetOwnershipTransfer`): the owner only; the stored pending transfer, else the latest
  inserted (by its UUID v7, assigned by the database in the order the requests of an organization
  serialize), while it is `pending` or `expired`, else `404 ownership-transfer.not-found`. The role
  of the actor and the transfer come from one tenant `REPEATABLE READ READ ONLY` snapshot. A
  party's `name` is read from the directory, `null` once its account is deleted.
- **Request** (`RequestOwnershipTransfer`), in the order of the contract and of the locks: the
  directory entries (share), then the memberships of the actor and of the proposed member
  (`FOR UPDATE`), and the owner only (`403`, or `404 organization.not-found` for a non-member),
  before the headers are judged and before any in-progress answer; the `Idempotency-Key`
  (`400 request.invalid` with an issue on the header when missing or malformed;
  `request_replays`, operation `ownership-transfer.request`, the canonical request being the
  proposed `memberId`; its scoped key tried once, `409 idempotency.request-in-progress` while its
  request runs); then the organization (`FOR NO KEY UPDATE`) and the pending transfer
  (`FOR UPDATE`); under them another member `422 idempotency.key-reused`, a record whose transfer is
  still the pending one replays its `201` body, any other `409 ownership-transfer.replay-superseded`
  with `details.transferId`; only then the optional `If-Match`, on the version of the locked
  organization (`400` when malformed, `412`), so a profile update that commits while the request
  waits is judged; the member (`404 member.not-found`, a
  removed one included); an admin or a member (`422 ownership-transfer.recipient-ineligible` with
  `details.role`, `guest` or `owner`). The pending transfer is cancelled in the same transaction
  (`reason: replaced`), or, when its days passed, stored as `expired` without an event. The new
  transfer, `organization.ownership-transfer-requested.v1` (the requester's name as an invitation
  names its sender, the recipient's role, the organization's name), the audit entries and the
  replay record commit together, dated by the instant read once every lock is held. The recent
  authentication of the session is the gateway's.
- **Cancellation** (`CancelOwnershipTransfer`): the owner only; a pending transfer ends with
  `reason: cancelled`; without one, or with an expired one, `204` and nothing else. The request and
  the cancellation hold the directory entry of the recipient of the pending transfer they read
  first; a transfer replaced before they lock it, whose recipient's entry is not held, runs the work
  again (`StaleLockSetError`, three attempts), rather than taking that entry out of order.
- **Received list** (`ListReceivedOwnershipTransfers`): the pending transfers, not expired,
  proposed to the actor in every organization, most recent first, with the kit's cursor bound to
  the list (`received-ownership-transfers`).
- **Acceptance** (`AcceptOwnershipTransfer`): the account of the path, then the transfer located by
  id in a read-only system transaction, which must propose the actor
  (`404 ownership-transfer.not-found`). In the tenant transaction of its organization
  (`runInOrganizationOfTransfer`, built from the located row): the directory entries of the actor
  and of the previous owner in share mode, the account-deletion fence
  (`404 ownership-transfer.not-found` for a reserved account), both memberships (`FOR UPDATE`), the
  organization (`FOR NO KEY UPDATE`), then the transfer, still pending at the instant read once
  all are held (`409 ownership-transfer.not-pending` with `details.status`, however long the
  acceptance waited) and still made against both memberships (see Membership versions). The
  previous owner becomes an admin first (the partial unique index keeps one
  active owner), then the actor the owner, each membership one version up, the organization one
  version up with its `owner_user_id`, the transfer `accepted`, and
  `organization.ownership-transferred.v1` with both changes and their `membershipVersion`, never
  `member.role-changed.v1`; the `organization.ownership-transferred` audit entry targets the new
  owner's membership with `details.previousOwnerUserId`.
- **Refusal** (`DeclineOwnershipTransfer`): the checks of the acceptance, then the transfer
  `declined` and `organization.ownership-transfer-cancelled.v1` with `reason: declined`.
- **Recipient changed** (`followTransferRecipient`): `ChangeMemberRole` (to `guest`),
  `RemoveMember` and `RemoveDeletedUser` cancel the pending transfer proposed to that membership in
  their own transaction, with `reason: recipient-ineligible`, their actor, or the system
  `organization-service` for a deleted account. A change between admin and member makes the
  transfer follow the new version of the membership only when the membership it locked before the
  change was an admin or a member at the version the transfer follows; any other change (a
  membership a release without transfers changed meanwhile, then promoted back here) cancels it the
  same way, so an offer is never revived. The pending transfer is read `FOR UPDATE` and judged at
  the instant read after that lock: an expired one is left as is.
- **Expiry**: read from `expires_at` (7 days after the request), never by a job; an expired
  transfer emits nothing.

Rollback below this release: the previous release answers the routes `404` (`503` at the gateway)
and keeps `ownership_transfers`, which it never reads; a pending transfer whose memberships it
changed meanwhile can no longer be accepted once this release runs again (see Membership versions),
and the others stay acceptable until they expire.

### Deletion of an organization

The deletion (`@cadenway/contracts` 0.56.0, "Deletion of an organization" of
`openapi/internal/organization-service.yaml` and `openapi/public/organizations.yaml`, events of
`asyncapi/organization-service.yaml`). Its four routes (the impact, the scheduling, the owner's list
and the cancellation) are served only while `ORGANIZATION_DELETION_ENABLED` is `true` (default
`false`, in `.env.example` and `deploy/compose.yaml`): off, `OrganizationDeletionsServedGuard`
answers the `404 http.not-found` of an unserved route before the validation, which the gateway
answers `503 upstream.unavailable`. **Turn it on only once every deployed service that keeps data of
organizations or acts on them consumes `organization.deletion-scheduled.v1`,
`organization.deletion-cancelled.v1` and `organization.deleted.v1` and recovers missed deletions
through `GET /internal/v1/deleted-organizations`** ("Rollout of the deletion": identity-service,
billing-service, notification-service, task-service, automation-service, integration-service,
storage-service, document-service, search-service and realtime-gateway); nothing here can check it.
The access cut, the final deletion job, the tombstone export and the pending-deletion and deletion-state recovery reads run whatever the switch, so consumers can prepare their recovery independently of scheduling.

- **State.** `organizations.lifecycle` is `active`, `deletion-scheduled` from the commit of a
  scheduling until its cancellation or final deletion, then `deleted` until the erasure removes the
  row. `deletion_sequence` moves by one at every transition (scheduling, cancellation, final
  deletion) and is the `deletionSequence` of its event; the version moves by one too.
  `api_token_generation` moves by one at each cancellation and is the `apiTokenGeneration` of the
  membership proof. `organization_deletions` keeps each deletion with its id (the `deletionId`), its
  owner and `delete_at`, 30 days after the scheduling.
- **Scheduling** (`ScheduleOrganizationDeletion`), in the order of the contract and of the locks:
  the lifecycle lock (exclusive), the directory entries of the actor and of the recipient of a pending transfer (share), the
  actor's membership (share, so a request of transfer, which locks it for update, comes before or
  after), the owner only (`403`, `404 organization.not-found` for a non-member), the
  `Idempotency-Key` (`request_replays`, operation `organization-deletion.schedule`, the canonical
  request being the trimmed confirmation; its scoped key tried once), the organization
  (`FOR NO KEY UPDATE`, which serializes two schedulings) and its pending deletion (`FOR UPDATE`);
  under them another confirmation `422 idempotency.key-reused`, a record whose deletion is still the
  pending one replays its `202` body, any other `409 organization.deletion-replay-superseded` with
  `details.deletionId`; then `If-Match` (`412`), the confirmation
  (`422 organization.deletion-confirmation-mismatch`) and no pending deletion
  (`409 organization.deletion-scheduled` with `details.deleteAt`). It locks the pending transfer, the
  invitation link slot and the pending invitations, then, in one tenant transaction: the
  organization `deletion-scheduled`, the deletion, the pending transfer cancelled
  (`reason: organization-deletion-scheduled`, its event and audit entry; one already expired stored
  as expired), the link disabled, the audit entry `organization.deletion-scheduled`
  (`details.deleteAt`), `organization.deletion-scheduled.v1` (with `organization.name`) and the
  replay record. Its tenant transaction reaches an organization whose deletion is scheduled, for the
  replays and the `409`; a deleted one answers `404`.
- **Access cut.** From that commit, nobody's request reaches the organization, whoever the actor.
  The **lifecycle lock** of each organization, a transaction advisory lock
  (`hashtextextended('organization-lifecycle:' || id, 0)`), carries it: every write of a request
  holds it shared for its whole transaction, every deletion transition (scheduling, cancellation,
  final deletion) holds it exclusive, both as their first lock, before any row lock, so it closes
  no cycle with the row locks of the module. A transition waits for the writes in flight; a write
  that starts after it waits for its commit. `runInRequestOrganization` then reads the lifecycle
  and refuses one that is not `active` (`OrganizationInactiveError`, `404 organization.not-found`):
  every gateway route, the quota recipient routes and the active seat count. A write therefore
  either commits before the scheduling (a link it created is then disabled by the scheduling, a
  transfer it requested cancelled) or answers `404`: no change of a member, a role, an invitation,
  the link or a transfer commits after the access cut. A read-only transaction reads the lifecycle
  without the lock. The acceptances from outside the organization (an invitation, the link, a
  transfer and its refusal) hold the lock shared too and answer their own not-found code for an
  inactive organization (`invitation.not-found`, `invitation-link.not-found`,
  `ownership-transfer.not-found`); a transfer of a scheduled organization changes no ownership. The
  logo writes and the expiry of logo uploads hold it shared. The final deletion, which claims the
  organization row first, only tries the lock and leaves a busy organization to the next tick. The
  membership proof (`GET /internal/v1/search-membership`), the member names and the automation
  recipient check filter on the lifecycle in their own snapshot. The handlers of the Billing
  events reach a scheduled organization and acknowledge and drop an event of one deleted for good,
  its row `deleted` or gone with its tombstone kept. The removal of a deleted account locks the
  memberships, then their organizations `FOR NO KEY UPDATE`, and leaves out a deleted one, so it
  serializes with the final deletion. The organization leaves the received invitations, the
  memberships of an account for Realtime and the lists of its members, except its owner's entry,
  which carries `deletion`. The exports for rebuilds (`search-organizations`,
  `billing-organizations`, `billing-memberships`) keep a scheduled organization and leave out only
  a deleted one. A pending deletion still counts as an ownership for the account deletion
  reservation (`409 account.organization-owner`); a deleted organization no longer does, and the
  removal of a deleted account skips its memberships, so no `member.removed.v1` follows
  `organization.deleted.v1`. The final deletion drops the logo upload reservations of the
  organization, and the expiry skips a deleted one, so no `organization.logo-upload-abandoned.v1`
  follows either.
- **Impact** (`GetOrganizationDeletionImpact`): the owner only, the members that take a seat and
  the guests in one `REPEATABLE READ READ ONLY` tenant snapshot.
- **Owner's list** (`ListOwnedOrganizationDeletions`): a read-only system transaction filtered on
  the actor, by `organization_deletions_owner_pending_index`, `deleteAt` after now, with the kit's
  cursor bound to the list (`owned-organization-deletions`).
- **Cancellation** (`CancelOrganizationDeletion`): the account of the path, then the deletion
  located by id in a read-only system transaction, which must belong to the actor
  (`404 organization-deletion.not-found`). In the tenant transaction of its organization
  (`runInOrganizationOfDeletion`): the lifecycle lock (exclusive), the actor's directory entry, the organization
  (`FOR NO KEY UPDATE`), then the deletion (`FOR UPDATE`), still pending and before `deleteAt` at
  the instant read then; the deletion `cancelled`, the organization `active` with its version,
  `deletion_sequence` and `api_token_generation` one more each, the audit entry
  `organization.deletion-cancelled` and `organization.deletion-cancelled.v1`. The invitation link
  stays disabled, the cancelled transfer stays cancelled.
- **Final deletion** (`CompleteDueOrganizationDeletions`, job `organization.delete-due-organizations`
  every minute): one system transaction per due deletion claims it by locking its organization
  `FOR NO KEY UPDATE SKIP LOCKED` (a cancellation that holds it is skipped and wins if it commits
  first), tries the lifecycle lock without waiting (writes in flight leave the organization to the
  next tick), locks the deletion and checks it is still pending and
  due, then: the deletion `completed`, the organization `deleted` with its last version and
  sequence, `organization.deleted.v1` (system actor, owner and name), the tombstone dated by the
  `occurredAt` of the event and carrying the final deletion sequence, and the erasure work. A crash before the commit leaves the deletion due
  for the next tick.
- **Erasure** (`EraseDeletedOrganizations`, the same job after the final deletions): takes the lease
  (3 minutes) of the oldest unfinished erasure, then deletes the rows of the organization in system
  transactions of at most 1,000 deletes, table after table in the order of their foreign keys (audit
  entries, replay records, transfers, invitation emails, invitations, invitation batches, the link
  slot, logo reservations, the seat projection, memberships, deletions, the kit's idempotency keys and
  event versions), then the organization row, which frees its address, and marks the work done. A run
  stops after 60 seconds; another resumes once the lease lapses. It emits nothing. The tombstone and
  the outbox rows stay. Every batch reads by an index whose first column is `organization_id`, the invitations in two
  passes (pending, then answered or revoked); only the few `event_versions` rows of the kit are
  read without one.
- **Tombstones** (`ListDeletedOrganizations`): `GET /internal/v1/deleted-organizations` for the
  `system` actor of each erasing issuer, without organization, role or scopes, in the order of
  deletion; its cursor is signed with `SEARCH_PROJECTION_CURSOR_SECRET` under its own scope (without
  the key, `503 organization.unavailable`). Served whatever the switch.
- **Pending recovery export** (`ListPendingOrganizationDeletions`): a read-only system transaction
  reads one page in a single statement, ordered by immutable organization id, including overdue
  deletions not yet finalized. The next page starts strictly after the last returned id; the
  operation-bound authenticated cursor uses `SEARCH_PROJECTION_CURSOR_SECRET`. Each page is its
  own snapshot and the scan is a hint, not a lock or proof that a missing stop may be released.
- **Deletion-state lookup** (`GetOrganizationDeletionStates`): a read-only repeatable-read system
  transaction resolves at most 100 requested ids, deduplicated without regard to case. Live
  organizations and their pending deletion are read together, then tombstones for ids without a
  live row, including organizations whose finalized rows await erasure. Each id appears once in
  `items` or `unknown`. A deleted state uses the sequence in the tombstone, which can be null for
  historical rows; unknown states and failures never prove that a stop can be released.

For stop reconciliation, deploy the two recovery routes and the tombstone sequence backfill first;
then task-service, integration-service, notification-service and automation-service add their
reconciliation and terminal fences, as the installed AsyncAPI's "Rollout of the deletion" states.
Consumers encountering an unavailable lookup keep their stops. After migration `0022`, the migrator
holds its advisory lock while backfilling null tombstone sequences from surviving organization rows
in independently committed system transactions of at most 500 rows. It leaves rows whose organization
is gone null and never overwrites a recorded sequence. The step resumes on rerun; an old replica that
writes a null sequence after its final pass needs a later migrator run while its organization remains.

Rollback below this release: **never while any deletion is pending or any erasure is unfinished.**
The previous release ignores `lifecycle`: it would serve a scheduled organization again without the
access cut, and a deleted one whose rows are not erased yet, and it runs neither the final deletion
nor the erasure. Turn `ORGANIZATION_DELETION_ENABLED` off first, wait until every pending deletion is
cancelled or carried out and every erasure is done, then check, as `organization_migrator` with
`set_config('app.system_access', 'on', true)` in the transaction, that this returns `0` and `0`:

```sql
select
  (select count(*) from organization_deletions where status = 'pending') as pending_deletions,
  (select count(*) from organization_erasures where completed_at is null) as unfinished_erasures;
```

With the switch off no deletion can be scheduled meanwhile. A pending deletion that must not wait
for its `deleteAt` blocks the rollback: roll forward instead. Its replicas do not run the job; the
persisted schedule may stay without a worker until this release runs again.

The scheduling keeps no hourly allowance of fresh keyed writes, unlike the invitation link and the
transfers: the contract declares no `429` for it, and a second scheduling of a pending organization
answers `409` before any replay record is written, so the records stay bounded by the cancellations.

### Audit log

`GET /internal/v1/audit-log` (`listAuditLogInternal`, `@cadenway/contracts` 0.51.0) answers a page
of the entries of the organization of the token, `occurredAt` descending then `id` descending, with
`retentionDays` (90, or 730 while the applied plan is `enterprise`; see Audit log retention), to
the owner and the admins only
(`403 organization.role-forbidden` for a member or a guest, `404 organization.not-found` for a
non-member). The filters `category` (comma-separated), `actorId`, `occurredFrom` (inclusive) and
`occurredTo` (exclusive) combine; `occurredFrom` later than `occurredTo` answers
`400 request.invalid`, as does a category given twice (`uniqueItems` of the contract, which the
generated validator does not check). The period bounds are read exactly (`toExactInstant`), never
through a `Date`: their year as written, a bound whose UTC year falls outside 0001 to 9999 answering
`400 request.invalid`; the range check compares every digit sent; the SQL and the cursor binding use
the bound rounded up to the microsecond the log stores, which keeps `occurredFrom` inclusive and
`occurredTo` exclusive for any number of digits. An `actorId` spelled as a UUID is lower-cased, the
spelling the log keeps. The cursor is the kit's cursor, bound to the filters (categories sorted,
instants canonical): sent with other filters it answers `400 request.invalid`. Its key is the
stored instant with its microseconds, so entries of one millisecond never skip or repeat across
pages. `occurredAt` answers the stored instant to the microsecond, without the trailing zeros of
its fraction (`2026-11-07T18:03:00Z`). The names of an account the directory holds as deleted are
hidden in the list and the export as soon as the directory forgets it (`null`, "Former member"),
before the erasure job clears the stored ones: a primary key probe of
the directory per name. Only the entries that retention keeps are listed, even before the purge deletes
the older ones. An `actorId` with a NUL character, which PostgreSQL `text` cannot hold, answers
`400 request.invalid`. The actor's role, the projected plan and the page come from one tenant
`REPEATABLE READ READ ONLY` snapshot.

`GET /internal/v1/audit-log/export` (`exportAuditLogInternal`) reads every matching entry in the
same order and snapshot, 10,001 at most: more than 10,000 answer
`422 audit-log.export-row-limit-reached` with `details.maxRows: 10000`, before any byte. The file is
encoded row by row as the response drains (`toAuditCsvStream` piped into it with its
backpressure), and the handler writes the body itself, so neither the kit's `EtagInterceptor` nor
Express adds an `ETag`: `text/csv; charset=utf-8`, a UTF-8 byte order mark,
semicolons, every field quoted with embedded quotes doubled, CRLF line ends, the header row ("Date", "Author", "Action", "Target", "IP address") even without entries.
The headers and the labels of the actions and targets are in the language of the person who
exports: English by default (`audit-csv-catalog.mapper.ts`), French from
`audit-csv-french-catalog.mapper.ts`, the only file of the service that holds French, when the
BCP 47 tag, compared without regard to case, is `fr` or starts with `fr-` (`auditCsvCatalogFor`). The tag is the optional `language` query
parameter (`AuditExportLanguage` of the contract), which the gateway forwards unchanged from the
public request and omits when it had none; it is not validated further, and any other value,
malformed included, gives English.
"Date" is the recorded UTC instant with `Z`, its fractional seconds included, as `occurredAt`
answers it; "Author" the recorded name, "Cadenway" for the system, "Former member" (or its French
label) once the account is deleted; "Action" and "Target" the labels
of the catalog ("changed the role of Inès Robert", "Member → Administrator"), an unknown later
action showing its code; "IP address" the address or "—". Recorded names and addresses stay as
recorded. A field starting with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`
(`escape_formulas` of `csv-stringify`). `Content-Disposition` is
`attachment; filename="<slug>-audit-log-<YYYY-MM-DD>.csv"`, the UTC day of the export, the slug
reduced to `[a-z0-9-]`. Both routes, refusals included, answer `Cache-Control: private, no-store`
(`installOrganizationAuthorityCachePolicy`).

**Recording.** The use cases record their entries through the `AuditRecorder` of their store
(`application/ports/outbound/persistence/audit/`), in the transaction of the action, next to its
event when it has one:

| Action                               | Recorded by                                                                                                                                                                                                                                     | Target, details                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `organization.created`               | `CreateOrganization` (system transaction of the creation)                                                                                                                                                                                       | The organization                                               |
| `organization.updated`               | `UpdateOrganization`, when something moved                                                                                                                                                                                                      | The organization, `changed`                                    |
| `organization.logo-changed`          | `PublishOrganizationLogo`, `RemoveOrganizationLogo`, when it moved                                                                                                                                                                              | The organization                                               |
| `member.joined`                      | `CreateOrganization` (the owner), `AcceptInvitation`, `AcceptInvitationLink` (a new member)                                                                                                                                                     | The membership, `role`                                         |
| `member.role-changed`                | `ChangeMemberRole`, when the role moved                                                                                                                                                                                                         | The membership, `role`, `previousRole`                         |
| `member.removed`                     | `RemoveMember`; `RemoveDeletedUser` as `organization-service`                                                                                                                                                                                   | The membership, `role` it had                                  |
| `invitation.issued`                  | `CreateOrganization`, `InviteMembers` (both routes), `ResendInvitation`                                                                                                                                                                         | The invitation and its address, `role`                         |
| `invitation.revoked`                 | `RevokeInvitation`, when it was pending (it publishes nothing)                                                                                                                                                                                  | The invitation and its address                                 |
| `invitation-link.created`            | `CreateInvitationLink`, not on a replay (it publishes nothing)                                                                                                                                                                                  | The link by id, `role`, `validityDays`, `allowedEmailDomain`   |
| `invitation-link.regenerated`        | `RegenerateInvitationLink`, not on a replay                                                                                                                                                                                                     | The link by id (the new one)                                   |
| `invitation-link.disabled`           | `DisableInvitationLink`, when there was a link                                                                                                                                                                                                  | The link by id                                                 |
| `ownership-transfer.requested`       | `RequestOwnershipTransfer`, not on a replay                                                                                                                                                                                                     | The proposed owner's membership                                |
| `ownership-transfer.cancelled`       | `RequestOwnershipTransfer` (`replaced`), `CancelOwnershipTransfer` (`cancelled`), `DeclineOwnershipTransfer` (`declined`), `ChangeMemberRole`, `RemoveMember`, `RemoveDeletedUser` (`recipient-ineligible`, the last as `organization-service`) | The proposed owner's membership, `reason`                      |
| `organization.ownership-transferred` | `AcceptOwnershipTransfer`                                                                                                                                                                                                                       | The new owner's membership, `previousOwnerUserId` and its name |

The recorder reads the actor's name and a member target's name from the user directory and an
organization's name from the organization, in the transaction, so they are the names the action
committed with (`null` for an account deleted, `deleted` checked as well, or never
synchronized); it fills `details.previousOwnerName` from `details.previousOwnerUserId` the same
way, for an accepted transfer of ownership. **Each name is read under a share lock on the directory
entry of its account**, held until the commit, and every audited use case takes those locks first,
before any other (`AuditRecorder.holdNames`: its actor and the account of the membership it acts on,
in account id order; the creation and the acceptance already start by holding the actor's entry).
`RemoveDeletedUser` locks the same entry for update before it touches the memberships, so the two
always run one after the other, in one lock order: a deletion that commits first leaves no name to
read, and one that comes second waits for the action and its forgetting sees the entry
(`tests/audit-log.int-spec.ts` interleaves both orders). Every account id is stored lower-cased
(the actor of a user, a member target's account, `details.previousOwnerUserId`, checked by the
table), so the forgetting finds it whatever the spelling of the token or of the event. An action
of this service is dated by `clock_timestamp()` at its insert, after the locks of its change, not
by the start of its transaction: two changes that serialize keep the order in which they took
effect. A replayed keyed batch, a role kept, a patch that moves nothing and a second
revocation record nothing; so do a replayed rotation of the invitation link and a second disabling.
A replayed request of transfer and a cancellation without a pending transfer record nothing.

**Client address.** The controllers of the recorded routes pass `toClientAddress(request)`: the
`X-Forwarded-For` the gateway sends, read only from a verified token of the issuer `api-gateway`,
and kept only when it is exactly one IPv4 or IPv6 address of 45 characters at most; anything else
(a list, a malformed value, another caller) records `null`, as a request without it does. System
entries and the facts of billing-service never carry one.

### Audit log retention

One rule for the purge, the list and the export (`openapi/internal/organization-service.yaml`,
"Audit log": 90 days, or 730 while the latest entitlement applied from `subscription.changed.v1` is
`enterprise`):

- **The applied plan** is the Billing projection of the organization
  (`organization_seat_entitlements`); without a row, the legacy Free baseline of version 0, which
  Billing's contract gives an organization with no versioned entitlement. Free and any plan other
  than `enterprise` keep 90 days; `enterprise` keeps 730. Its version, a `bigint`, is read and
  compared in decimal, exactly, whatever its size.
- **One bound.** A retention starts at `auditRetentionStart(days, now)` on the clock of the service:
  the list and the export keep the entries at or after it, the purge deletes those before it, so an
  entry the purge may delete is never one a read still shows.
- **Reads.** The list and the export answer that retention in `retentionDays` and bound their
  entries by it (`auditRetentionDaysOf` of the applied plan), even before the purge deletes the
  older ones.
- **Purge, past 730 days.** Entries older than 730 days, the longest retention, are deleted without
  asking anyone.
- **Purge, between 90 and 730 days.** Only for an applied plan other than `enterprise`. Before each
  deleting batch, the purge asks Billing's signed `getBillingEntitlementInternal` live, outside any
  transaction (`HttpBillingEntitlements`, `BILLING_SERVICE_URL` and the Organization signing key;
  the client's circuit breaker fails fast after 5 consecutive failures), **as a veto only**: an
  `enterprise` answer, a valid veto, skips the organization in this run, and so does no
  confirmation at all, told apart by reason: `refused` (a client error but `429`, a token Billing
  does not trust included), `invalid` (an answer outside the contract), `unavailable` (a server
  error, `429`, a timeout, a transport failure, an open circuit) or `unconfigured`. A run that kept
  organizations unconfirmed logs one `warn` with their counts by reason, no id. Billing can keep
  entries longer, never shorten their retention, and nothing it answers is stored. The
  batch then takes the seat admission lock `ApplySeatEntitlement` holds while it applies a
  snapshot, reads the applied plan again and deletes nothing unless its plan and version are still
  those read with the window, so a snapshot applied meanwhile skips it.
- **Known residual risk.** An upgrade to `enterprise` that commits in Billing after the answer that
  allowed a batch and before the projection applies it does not stop that one batch (at most 1,000
  entries between 90 and 730 days old): Billing owns the plan and offers no lock to share, and the
  window is the round trip and one bounded delete. A downgrade Billing committed and the projection
  has not applied yet keeps the longer retention until it is applied.

### Audit log purge

The system schedule `organization.purge-audit-entries` runs every hour at minute 17 in UTC
(`PurgeExpiredAuditEntries`, queue declared in `src/config/job-queues.ts` and provisioned by the
migrator; its job expires after 300 s). A run examines at most 500 organizations, in id order,
after the one a previous run handled last (`audit_log_states.purge_after_organization_id`), in one
read-only statement that also reads the applied plan of each and whether it holds entries past 90
days, between 90 and 730 days and past 730 days (index probes on the organization index; an entry
references its organization, so none is missed). It applies the retention above in system
transactions of at most 1,000 entries deleted by primary key, at most 5 for one organization a
visit and 50 a run, and starts no work after 240 s, so a slow Billing cannot push it past its job's
time. **It saves the cursor after every organization**, so a retry or the next run never handles
the same organizations again, and after the run where the window ended, or `null` once it reached
the last organization. The bounds come from the clock of the service (see Audit log retention):
the window at the start of the run, each batch when it starts. **An organization whose purge fails
is skipped**, counted in the same `warn` as the unconfirmed ones and passed by the cursor, so it
never stalls the others; 3 failing in a row fail the run, which leaves an outage to the queue's
retries instead of skipping every organization. A failed run is retried by its queue (the defaults
of `@cadenway/nest-jobs`); deleting expired entries again is harmless. An exhausted run goes to the dead-letter queue: an operator checks its error, fixes the
cause, and the next tick continues from the cursor.

### Erasure of deleted accounts

The system schedule `organization.forget-deleted-accounts` runs every 10 minutes in UTC
(`ForgetDeletedAccounts`), on a queue of its own, so its retries and dead letter do not depend on
the retention purge. It clears the names that accounts the directory holds as deleted still carry,
as actor, as the account of a member target or as previous owner, keeping the ids.
`user.deleted.v1` leaves all of them to it (the names are hidden when read from the moment the
directory forgets the account), and it also catches a deletion applied by a release without the
audit log. Each system transaction reads a window of at most 1,000 directory entries after its own
cursor (`audit_log_states.forget_after_user_id`, the primary key in order) and, for the deleted
ones, clears at most 1,000 distinct entries through the three partial indexes of the entries that
still carry a name, the candidates chosen in id order. It moves the cursor past the window, or to
`null` after the last entry, only when it selected fewer candidates than its batch, so none is left:
a full selection keeps the cursor even when a concurrent purge deleted some candidates before the
update reached them. At most 20 transactions a run. An exhausted run goes to the
dead-letter queue: an operator fixes the cause and the next tick continues.

### Rollout and rollback of the audit log

Entries are recorded only by replicas running this release or a later one: a write served by a
replica of an earlier release during a rolling deploy, or after a rollback below this release, is
not recorded, and the log cannot recover it. The log states when it started (`audit_log_states`);
once the audit log is live, avoid rolling back below this release. A rollback keeps the tables,
whose rows the earlier release ignores; its replicas do not run the two schedules, whose persisted
schedules may stay without a worker until this release runs again.

## Events emitted

All appended to the outbox in the transaction of the change, with the organization of the change
and the version of the aggregate after it; none is restricted.

| Event                                          | When                                                                                                         | Actor                                                | Version           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ----------------- |
| `organization.created.v1`                      | An organization is created                                                                                   | The creator, its owner                               | 1                 |
| `organization.updated.v1`                      | A patch of the organization moves something (`changed`)                                                      | The owner or the admin                               | Organization's    |
| `organization.logo-changed.v1`                 | The active logo reference is set, replaced or removed                                                        | The owner or the admin                               | Logo generation   |
| `organization.logo-upload-abandoned.v1`        | An unusable pending reservation becomes terminal                                                             | Organization service                                 | 1                 |
| `member.joined.v1`                             | The owner at the creation; an account that accepts an invitation or joins with the link (`invitationLinkId`) | The account that joined                              | 1                 |
| `member.role-changed.v1`                       | A member gets another role                                                                                   | The owner or the admin                               | Membership's (2+) |
| `member.removed.v1`                            | A member is removed, or an account is deleted; its last event                                                | Owner, admin or system                               | Membership's (2+) |
| `invitation.issued.v1`                         | An invitation is created (batch or creation form) or resent                                                  | The sender, also inviter                             | Invitation's      |
| `organization.ownership-transfer-requested.v1` | The owner asks for a transfer (switch on)                                                                    | The owner                                            | Transfer's, 1     |
| `organization.ownership-transfer-cancelled.v1` | A pending transfer ends otherwise than accepted (`reason`)                                                   | Owner, proposed owner, owner or admin, or the system | Transfer's, 2     |
| `organization.ownership-transferred.v1`        | A transfer is accepted: both role changes, each with its `membershipVersion`                                 | The new owner                                        | Organization's    |
| `organization.deletion-scheduled.v1`           | The owner schedules the deletion (`deletionSequence`, `deleteAt`, `organization.name`)                       | The owner                                            | Organization's    |
| `organization.deletion-cancelled.v1`           | The owner cancels a pending deletion (`deletionSequence`)                                                    | The owner                                            | Organization's    |
| `organization.deleted.v1`                      | The final deletion at `deleteAt`, the last event of the organization (`ownerUserId`, `organization.name`)    | System                                               | Organization's    |

Revoking and refusing emit nothing; a patch or a role change that moves nothing emits nothing. An
expired transfer emits nothing. The acceptance of a transfer emits no `member.role-changed.v1`,
which keeps its invariant that a role never becomes nor stops being `owner`.
The removals of a deleted account carry the actor `{ type: 'system', id: 'organization-service' }`
(`asyncapi/organization-service.yaml`), one event per organization, appended in the system
transaction of the removal.
The language of `invitation.issued.v1` is the default language of the organization.

## Offline membership export

For offline Task restoration, the following command streams active membership generations and
tombstones from the Organization database in pages of 500.

```sh
node --import @cadenway/nest-common/register \
  dist/modules/organizations/infrastructure/adapters/membership-export/export-memberships.js
```

The command uses one read-only repeatable-read transaction under the service role. Its
newline-delimited JSON records include the organization, membership and account IDs, role,
version and timestamps. The closing count is written after the database snapshot closes.
Ops protects the stream between the Organization exporter and the Task importer.

## Events consumed

| Event                                   | Durable consumer                                     | Effect                          |
| --------------------------------------- | ---------------------------------------------------- | ------------------------------- |
| `user.signed-up.v1`                     | `organization-service__project-user-signed-up`       | Name and address, not verified  |
| `user.email-verified.v1`                | `organization-service__project-user-email-verified`  | Verified address                |
| `user.profile-updated.v1`               | `organization-service__project-user-profile-updated` | Name                            |
| `user.email-changed.v1`                 | `organization-service__project-user-email-changed`   | Verified address                |
| `user.two-step-verification-changed.v1` | `organization-service__project-user-two-step`        | Two-step verification on or off |
| `user.activity-recorded.v1`             | `organization-service__project-member-activity`      | Last activity, when enabled     |
| `user.deleted.v1`                       | `organization-service__remove-deleted-user`          | Memberships removed, forgotten  |
| `subscription.changed.v1`               | `organization-service__record-subscription-change`   | Audit entry, when enabled       |
| `quota.threshold-reached.v1`            | `organization-service__record-quota-threshold`       | Audit entry, when enabled       |
| `quota.threshold-reached.v2`            | `organization-service__record-quota-threshold-v2`    | Monthly audit entry, if enabled |

- Each handler starts from what `EVENTS` still holds (`deliverPolicy: 'all'`): a new deployment
  learns the accounts of the last seven days before it started, not only the next ones.
- The deduplicator of `OutboxModule` records `(consumer, event id)` in `processed_events` in the
  system transaction of the delivery, with the effect: a redelivery is skipped. The events travel
  on separate subjects and consumers, so `claimVersion` (per consumer) cannot order them: each
  part of an entry keeps the version of the account that set it (`name_version`, `email_version`,
  `two_step_verification_version`) and an older event never overwrites a newer one, whatever the
  order of arrival. `user.email-changed.v1` sets the address, verified, by version, as
  `user.email-verified.v1` does; its name, device and previous address are for
  notification-service and are not read.
- `user.two-step-verification-changed.v1` sets `two_step_verification_enabled` from its `enabled`,
  by version, whatever its `change` (a value this service does not know included, as the contract
  asks), for the column "Two-step"; an account no such event reached is `false`. **Data
  minimisation**: the handler reads `userId`, `version` and `enabled` only. The device and the IP
  address (`client`), the address and the name (`recipient`), the language, the time zone, the
  methods, the backup codes left and the security key are for the email of notification-service:
  they are never passed to the use case, stored, nor logged here (the kit logs no payload). They
  still reach this service on the wire, and a dead letter of this consumer keeps the whole message
  in `EVENTS_DLQ` (30 days), as for every event of `EVENTS` (the kit drops the body of restricted
  events only): an open question left to the user in P2c-2, for cadenway-api-contracts,
  cadenway-service-kit and cadenway-ops.
  Accounts that turned two-step verification on before the stream retention of their event and
  before this module first consumed it stay `false` until their next change (see "Beyond the
  retention of the stream"). **Deployment prerequisite**: this module's release runs in an
  environment before the gateway exposes the setup routes of two-step verification there, so that
  no such account exists; nothing here enforces it.
- `user.deleted.v1` (decision 9 of P2c), in one system transaction: the directory entry is locked,
  every active membership of the account is locked and removed with its `member.removed.v1`, and
  the entry forgets the name, the address and the two-step verification and becomes a former
  member (`deleted`), its versions raised to the one of the deletion. A deleted entry ends the
  work at once, so the same deletion applied again, under another event id, changes nothing; no
  later event of the account applies, whatever its version, so a late event never brings it back.
  A deletion a replica of the previous release applies during the rollout leaves
  `two_step_verification_enabled` as it was: the entry has no membership left, so the flag is never
  answered; a later release may clear such rows in batches.
- `user.deleted.v1` also records one `member.removed` audit entry per removed membership, with the
  system actor `organization-service` and no address, after the directory forgot the account (so it
  names nobody). It updates no other audit entry: its transaction stays bounded by the memberships
  of the account. From its commit, the list and the export hide the account's name wherever it
  appears (actor, member target, previous owner), and the erasure job clears the stored
  names in bounded batches (see Erasure of deleted accounts), keeping the ids. An action that names the account holds its directory entry in share mode from the start
  of its transaction (see Audit log, Recording), so it either commits before the deletion locks the
  entry, and the forgetting sees its entry, or reads no name after it. What a release without the
  audit log left named is cleared by the erasure job (see Erasure of deleted accounts).
- The entry is locked (`select … for update` after an `insert … on conflict do nothing`), so two
  events of one account apply one after the other. The acceptance of an invitation and the
  creation of an organization hold the entry of their actor in share mode (`select … for share`)
  until they commit, before they write a membership: a deletion under way is waited for, then
  leaves a tombstone (`invitation.not-found`) and no synchronized account
  (`user.not-synchronized`), and a deletion that comes later waits for them and finds the new
  membership (the owner of a new organization refuses it).
- `ReserveAccountDeletion` uses a system transaction restricted to one account. It locks that
  account's directory entry, checks its active owner memberships, and stores the first deletion
  attempt in the nullable `directory_users.deletion_attempt_id` added by migration `0009`.
  Organization creation and invitation acceptance check the reservation under their shared
  directory lock. Migration `0011` also rejects new active memberships, restorations of removed
  memberships and promotions to owner for reserved or deleted accounts. The trigger holds the same
  directory lock so the check also covers writes from a previous application image. Retrying the
  same attempt reuses the reservation until the deletion event commits. A definitive owner refusal
  includes up to 100 ordered organization IDs as evidence. The unscoped Identity system actor calls
  `PUT /internal/v1/users/{userId}/account-deletion-reservations/{attemptId}`. Every response is
  private and uncacheable. Enable the caller after migration `0011` and the Organization endpoint
  are available. Keep a reservation-aware Organization rollback image once Identity can reserve
  attempts. Before
  restoring either service database, pause and drain the Identity deletion workers. Reconcile
  outstanding claims and reservations against the restored authority before resuming deletion.
- The directory tracks account status, member display and two-step verification. Its consumers
  retry on `DIRECTORY_REDELIVERY` (`application/models/directory/`): 1 s, 5 s, 30 s, 2 min, 10 min,
  30 min, then every hour, 32 deliveries, about 25 h 43 min before the dead letter. The same
  schedule protects the deletion event, which removes the account's memberships and emits
  `member.removed.v1`. The kit applies the schedule with `nak(delay)` and sets `max_deliver` to 32
  on each consumer at startup.
  **A rollout of this schedule, or of any change to it, must replace every replica**: a replica
  still on the previous limit (5 deliveries) treats its own last delivery as final and can use up
  the remaining deliveries at once, and sets `max_deliver` back when it restarts.
- A dead letter of these consumers is replayed by an operator once its cause is fixed; applying an
  event twice changes nothing.
- The NATS user `organization` may create, read, pull from and acknowledge on these six consumers
  only, each by its exact name and filter (cadenway-ops, `docs/messaging.md`); `compose.dev.yaml`
  grants the same, so a handler without its grant fails to start in the integration tests. A new
  handler gets its consumer granted in cadenway-ops before the release that adds it: the grants of
  `project-user-email-changed` and `remove-deleted-user` are deployed before this module's release
  that subscribes them, and the grant of `project-user-two-step` (filter
  `evt.user.two-step-verification-changed.v1`) before the release that subscribes it.

**Beyond the retention of the stream.** An account whose events left `EVENTS` (seven days) before
this service first consumed them, or a directory lost and recreated, is not recovered by the
stream. The kit's rebuild fits (identity-service would re-emit its accounts with `RebuildEmitter`
on `rebuild.organization.user`, which the `organization` user may subscribe to, and this module
would apply each item with `onRebuild`), but no rebuild item schema of the accounts exists in
`@cadenway/contracts` and identity-service has no rebuild use case: **open decision**, reported to
cadenway-api-contracts and identity-service. Until then, a directory entry missing for an old
account answers `404 user.not-synchronized` at the creation of an organization, and an empty list
of received invitations.

### Last activity of the members

`user.activity-recorded.v1` of identity-service (`@cadenway/contracts` 0.58.0, "Last activity" of
`openapi/internal/organization-service.yaml`) is consumed by
`organization-service__project-member-activity` on `EVENTS`, from what the stream still holds,
when `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED=true` (default `false`). The deployment and the
container use that one name: cadenway-ops sets it in the environment, `deploy/compose.yaml` passes
it on as is, and `.env.example` documents it. Unlike the directory
events, it belongs to an organization: the kit runs the handler in the tenant of the event's
`organizationId`, and the deduplicator records `(consumer, event id)` in that tenant transaction,
with the effect.

- `RecordMemberActivity` (`reachInactive`, as every event handler) runs one conditional update by
  primary key of `members`: the membership `memberId` of that organization, active, of the account
  `userId`. `last_active_at` and `activity_version` are each a maximum (`greatest`), so a
  redelivery, a late window or an older version emitted again never moves either back, and any
  order of arrival ends in the same state; a statement that would advance neither writes nothing.
  The version is the activity record's own stream keyed by the membership, never compared with an
  account version nor with `claimVersion`.
- A removed membership, one of another account, an unknown one or an organization this service no
  longer holds (erased, or never known) matches no row: the event is acknowledged and changes
  nothing. A removal, whatever its cause (`DELETE`, `user.deleted.v1`), clears both columns in the
  statement that removes the membership, and a membership is never reactivated, so a later window
  of it stays ignored.
- Recording moves neither `members.version` (the `ETag`) nor `updated_at`, writes no audit entry and
  appends no event. **Data minimisation**: the handler reads `memberId`, `userId`, `lastActiveAt`
  and `version` only; the actor and `occurredAt` are neither stored nor logged, and no history is
  kept.
- A failing delivery retries after 1 s, 5 s, 30 s, 2 min, 10 min then 30 min, 8 deliveries, about
  1 h 13 min before the dead letter: longer than the kit's default, so a short database outage does
  not dead-letter every window in flight, and shorter than the directory's day, since the member's
  next window, five minutes later, supersedes a lost one. A dead letter may be replayed or dropped:
  applying it again changes nothing once a newer window is recorded.
- Members answer `lastActiveAt` (the window, or `null` while none is recorded, as every membership
  starts, those older than `0023` included: no activity is recovered from before) to the owner and
  the admins only (`seesMemberActivity`, the role of the actor in this module's members, never the
  token), in the list, the reading of a member and the answer of a change of role; absent for
  anyone else.

**Rollout.** Additive: the field is optional in the contract and the gateway passes it on as is.
cadenway-ops first grants the NATS user `organization` the consumer
`organization-service__project-member-activity` on `EVENTS` with the filter
`evt.user.activity-recorded.v1` (create, info, next, acknowledgement, as for the other consumers);
then this release runs (migration `0023` first), the switch off; then the switch is turned on. A
handler without its grant fails to start, hence the switch. Mixed versions break nothing: an older
gateway never marks a request, so identity-service records nothing; an older identity-service
ignores the marker and emits nothing; while the switch is off, or before this release, the events
stay in `EVENTS` (seven days) for the durable to start from, and the list answers `null`.

**Rollback floor.** Once `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED` is on, this release is the
rollback floor of the service: a previous release removes memberships without clearing their
activity, so a removed membership would keep a window it no longer owns (never answered, since a
removed membership is not listed, but kept against the minimisation rule). If a rollback happens
anyway, nothing else breaks: the older release neither subscribes the consumer nor reads the
columns, and the durable keeps its position on the broker for this release to resume from. When
this release runs again, its migrator repairs the rows: on every run, after the migrations and
under their advisory lock, `clearRemovedMemberActivity` (`src/infrastructure/database/`) clears
`last_active_at` and `activity_version` of every removed membership that still holds them, in
system transactions of at most 500 rows with keyset paging on the primary key, each committed on
its own. It is idempotent, and a run that finds nothing scans `members` once and writes nothing.
The migrator runs before the new replicas, so an older replica still serving during a rolling
upgrade (or a re-upgrade) can remove a membership after it: the system job
`organization.clear-removed-member-activity` (`ClearRemovedMemberActivity`, at minute 23 of every
hour in UTC, its queue expiring a job after 300 s) runs the same `clearRemovedMemberActivity`, and
is scheduled whatever the switch says. A failed run is retried with the defaults of
`@cadenway/nest-jobs`, and the next tick clears what is left. After rolling back below this
release, its persisted schedule stays without a worker; an operator may remove it as
`organization_migrator`:
`DELETE FROM pgboss.schedule WHERE name = 'organization.clear-removed-member-activity';`.

**Caching.** The `ETag` of a member is the version of the membership, the concurrency token
`If-Match` compares on a change of role, and a window does not move it
(`openapi/public/members.yaml`, "Status messages": not a validator of the representation). So the
member routes (`/internal/v1/members` and `/internal/v1/members/{memberId}`, every method) answer
`Cache-Control: private, no-store`, and their reads drop `If-None-Match` and `If-Modified-Since`
before the handler (`installOrganizationAuthorityCachePolicy`): a conditional read always answers
the whole current member, never a `304` over a newer `lastActiveAt`. The gateway does the same on
its public member reads (its `MODULE.md`, members module).

### Billing seat entitlement

`subscription.changed.v1` is consumed by `organization-service__project-seat-entitlement` on
`EVENTS` when `ORGANIZATION_SEAT_ENTITLEMENT_EVENTS_ENABLED=true`. The flag defaults to false
and can enable projection before quota enforcement. Deploy the exact consumer permissions and
reserve publication of `evt.subscription.changed.v1` for Billing before enabling the flag.
The published schema and the required `system` actor `billing-service` are validated before
opening the tenant transaction. The projector uses the full limits to validate a Free snapshot
and stores the plan, seat limit and version. The plan identifier remains extensible.

The durable starts from retained deliveries and resumes its position when restarted. The kit
commits its event-ID record with the projection in the same tenant transaction. The projection
independently fences duplicated, stale or conflicting snapshots under the seat admission lock.
A handler failure retries on 32 deliveries over about 25 hours and 43 minutes.
A malformed envelope goes straight to the dead-letter path. An operator may replay a valid
dead letter after resolving the delivery failure. A malformed envelope requires a correction
at the producer. Replaying retained messages covers the `EVENTS` retention window. Recovery
of an expired snapshot through the signed Billing entitlement endpoint is a separate rollout step.

**Rollback rule (`@cadenway/contracts` 0.52.0 limits).** A release before the one that accepts the
current Free allowance and lower Team limits refuses those snapshots: a Free snapshot of ten seats
and 5,000,000,000 bytes, and any Team snapshot below the projected limit. It still acknowledges
them, and the deduplicator records their event ids with the refusal, so neither a redelivery nor a
replay of `EVENTS` applies them once this release is back. Hence:

- **Once billing-service enables `BILLING_NEW_FREE_LIMITS_ENABLED` or
  `BILLING_SEAT_DECREASE_ENABLED`, never roll this service back below this release.**
- If a rollback is unavoidable, set `ORGANIZATION_SEAT_ENTITLEMENT_EVENTS_ENABLED=false` on the older
  release before it starts, and keep it off until this release runs again: the durable then
  consumes nothing, and the snapshots published meanwhile stay in `EVENTS` (seven days) for this
  release, which resumes the durable from its position. Admission meanwhile keeps the projection
  as it was, so an organization keeps its previous limit.
- **Known gap**: nothing recovers a snapshot an older release refused, or one that left `EVENTS`
  before this release resumed. Billing publishes no snapshot again on request, and this service
  does not read `getBillingEntitlementInternal` to reconcile its projection yet (storage-service
  does, for its byte limit); the organization keeps the stale limit until its next subscription
  change. A reconciliation from that operation is the separate rollout step above.

### Billing facts in the audit log

`subscription.changed.v1` and `quota.threshold-reached.v1` of billing-service are recorded in the
audit log of their organization by `organization-service__record-subscription-change` and
`organization-service__record-quota-threshold` on `EVENTS`, when `AUDIT_LOG_BILLING_EVENTS_ENABLED=true`
(default `false`, in `.env.example` and `deploy/compose.yaml`). The first is independent of the seat
projection's consumer of the same subject. Each starts from what `EVENTS` still holds
(`deliverPolicy: 'all'`: an entry keeps the `occurredAt` of the fact) and runs in the tenant
transaction of the event's organization, where the deduplicator records the event id with the
entry; the entry is also unique per (`organization_id`, `source_event_id`), so a delivery the
deduplicator missed records nothing more. **Release cutoff**: a fact whose `occurredAt` precedes the
start of the log is acknowledged and not recorded (`RecordBillingFact`), as the contract says the
log holds nothing from before the release that records it. The start is the single row of
`audit_log_states.started_at`, written once by migration `0016` (`now()` of the migration) and
compared by the database with the `occurredAt` string of the event, every fractional digit kept
(never through a `Date`, which also reaches the insert), in the transaction of the delivery, so it is stable across replicas, restarts and recreated consumers; the
consumers still start from what `EVENTS` holds, so the facts committed after the release are caught
up whenever the switch is turned on (within the 7 days of the stream). The schema and the `system` actor `billing-service` are
validated first: anything else is a dead letter. The entry keeps the plan, or the metric and the
threshold (the metric is also the target), never the limits nor the usage, with the actor
`billing-service`, no name and no address. A failure retries on the directory schedule (32
deliveries over about 25 h 43 min); a dead letter is replayed by an operator once its cause is
fixed, and recording it again changes nothing.

**NATS grants (cadenway-ops, before enabling the switch).** The `organization` user may create,
read, pull from and acknowledge on these two consumers, each by its exact name and filter, as
`compose.dev.yaml` grants them:

- `$JS.API.CONSUMER.CREATE.EVENTS.organization-service__record-subscription-change.evt.subscription.changed.v1`,
  `$JS.API.CONSUMER.INFO.EVENTS.organization-service__record-subscription-change`,
  `$JS.API.CONSUMER.MSG.NEXT.EVENTS.organization-service__record-subscription-change` and
  `$JS.ACK.EVENTS.organization-service__record-subscription-change.>`;
- the same four for `organization-service__record-quota-threshold` with the filter
  `evt.quota.threshold-reached.v1`.

Billing must keep publication of `evt.quota.threshold-reached.v1` to itself, as for
`evt.subscription.changed.v1`.

**Monthly allowances (`quota.threshold-reached.v2`).** `organization-service__record-quota-threshold-v2`
on `EVENTS`, when `AUDIT_LOG_QUOTA_V2_ENABLED=true` (default `false`, independent of
`AUDIT_LOG_BILLING_EVENTS_ENABLED`), records the crossings of `api-calls` and `automation-runs` as
`quota.threshold-reached` with the metric as target and `details.periodStart`, the month measured
(`@cadenway/contracts` 0.55.0), under the same validation, release cutoff, transaction and
redelivery as the v1 consumers. Its `seats` and `storage` crossings are twins of v1 ones (same
`version`), which the v1 consumer keeps recording: v2 acknowledges them without an entry, so a
crossing is never recorded twice and turning either switch off loses nothing the other records. A
metric this release does not know is acknowledged without an entry. A monthly crossing whose
`periodStart` is not the first instant of a UTC calendar month (`null`, another day or time) is an
invalid payload: terminated before the handler, a dead letter, never an entry. The entry is keyed by
`source_event_id` = the UUID v5 of the lower-cased event id in a namespace fixed by the handler.
Moving seats and storage to v2 is a later change. Its grant (cadenway-ops, before enabling the
switch) is the same four subjects for `organization-service__record-quota-threshold-v2` with the
filter `evt.quota.threshold-reached.v2`, and Billing must keep publication of
`evt.quota.threshold-reached.v2` to itself.

**Activation prerequisites of `AUDIT_LOG_QUOTA_V2_ENABLED`.**

1. The grant above is deployed in the environment.
2. Every api-gateway replica that serves the audit log runs a build on `@cadenway/contracts`
   0.55.0 or later: an older one validates the audit responses with an `AuditDetails` that has no
   `periodStart`, so the month of a monthly entry is lost on the way. Check the
   `@cadenway/contracts` version of the deployed gateway image (its `pnpm-lock.yaml`) for each
   replica, never only the release tag.
3. Verify through the public endpoint after enabling the switch in staging first: once Billing
   publishes a monthly crossing for a test organization, `GET /v1/organization/audit-log?category=billing`
   as its owner or an admin answers the `quota.threshold-reached` entry of `api-calls` or
   `automation-runs` with `details.periodStart`. Repeat the request until each replica has answered
   (or call each replica directly); an answer without `details.periodStart` names a replica to
   upgrade before the switch goes on in production. Turning the switch off stops new entries only:
   the recorded ones stay and keep their month in this service.

## Logo reservation expiry

The system schedule `organization.expire-logo-uploads` runs each minute in UTC. A bounded,
read-only system query selects up to 100 expired pending reservations by deadline. Each candidate
is rechecked under the organization and reservation locks in a separate tenant transaction. The
terminal state and `organization.logo-upload-abandoned.v1` commit together. Repeating the sweep
does not publish again. A stopped worker leaves the next tick to pick up remaining rows. An
operator checks the failed job's error, fixes the cause and requeues the sweep after an exhausted
retry. Storage uses the authoritative abandonment fact to reclaim the associated bytes.

## Invariants

- Roles (decision 1 of P2b): the owner and the admins update the organization, invite, see and
  manage the pending invitations, change roles and remove members, and see which members have
  two-step verification; members read the member list without it; guests do not read it
  (`403 organization.role-forbidden`). The owner is the creator and the only one; nobody changes
  their role or removes them (`422 member.owner-protected`) and nobody becomes owner
  (`role: owner` is refused by the contract schema) except by accepting a transfer of ownership,
  which makes the previous owner an admin in the same transaction. Decided from this module's
  members, never from the role or the scopes of the token.
- A transfer of ownership: at most one pending per organization, from the owner to an active admin
  or member, 7 days; it ends accepted, declined, cancelled (by the owner, by a newer request, or once
  its recipient is removed or becomes a guest) or expired; a replay of its request never replaces
  it again.
- An actor that is not an active member of the organization of the token answers
  `404 organization.not-found`; a member, an invitation or an organization of another organization
  is invisible to the tenant transaction and answers 404, never 403 (decision 9).
- The address is derived from the name as the creation form does (accents removed, lowercase,
  other runs to `-`, dashes trimmed, cut to 63, a trailing dash of the cut dropped); fewer than 2
  characters answers 422; unique across organizations, decided by the unique index (decision 10).
- An address, given or derived, that the web application keeps as the first path segment of its
  own pages (the list of `Slug` in `openapi/public/organizations.yaml`) answers
  `422 organization.slug-reserved`. A patch that sends the current address back keeps it, even
  when it became reserved after it was chosen; no migration renames such an address.
- A name is trimmed, 1 to 120 characters; a description has 280 characters at most; a website is
  an absolute http or https URL without credentials nor unencoded quotes, spaces or angle brackets
  (any other scheme, such as `javascript:`, is refused with 400).
- `memberCount` counts owner, admins and members, never guests.
- An invitation is valid 7 days from its last sending; a resend starts them again and adds a
  version; an expired invitation stays pending until resent or revoked; revoking a revoked one
  changes nothing; an answered one is never revoked, resent or answered again.
- Inviting answers per distinct address (case-insensitive, in the order given): `already-member`
  for the verified address of an active member, `already-invited` with the pending invitation,
  `invited` otherwise; the verified address of the creator in the creation form is
  `already-member`.
- The email of an invitation goes out at most once an hour: a resend less than an hour after its
  `sentAt` (the issue or the previous resend) answers `429 invitation.resend-throttled` with
  `details.resendAvailableAt`, `sentAt` plus one hour, checked after the invitation is found and
  pending (decision 1 of the P2b security follow-ups).
- Both the organization and the sender allow at most 100 invitation emails in any 24 hours.
  Each newly invited address and each resend takes one from both budgets. A creation, batch or
  resend exceeding either allowance answers `429 invitation.daily-limit-reached` and writes,
  sends and emits nothing. Batches with no new invitations consume no units.
- An invitation batch may carry an `Idempotency-Key`, scoped to the organization of the token, the
  acting user and the operation: the same key from another user or in another organization runs a
  fresh batch. The actor's owner or admin role and the organization are checked before anything
  else, so a request whose authorization no longer holds answers as a fresh one would (`403`,
  `404`), never with the stored result. An equivalent batch (the same distinct addresses, without
  regard to case, in the same order, with the same role) replays the stored `200` body for 24 hours
  without sending, emitting or charging either allowance, to every retry, concurrent ones
  included; another batch answers `422 idempotency.key-reused`, whether the key's batch is still
  running or committed, and never runs: the first batch that reserves a key is the only one that
  can; an equivalent batch still running with the key answers
  `409 idempotency.request-in-progress`, and only that. Only a `200` is recorded: a `429` or any
  other error leaves nothing (its reservation is deleted), and the key runs again once it can
  succeed.
- Replay record budget (`inviteMembersKeyedInternal`, "Replay record budget"): an organization
  holds at most `KEYED_INVITATION_BATCH_BUDGET` (1,000) keyed batches at once, across its users
  and both invitation routes: its records still inside their 24 hours plus its reservations under
  a live lease. A reservation counts from the moment it is taken until its batch stores its
  record (it then counts as that record) or its lease ends: a batch stores its record only while
  its lease, as its reservation committed it, still has 5 s to run (see Transactions), so a
  reservation past its lease is abandoned and never counts, whoever still holds its row. The
  budget is checked only for a key without a live row, after the authorization, the organization
  and the replay lookup, and before the daily allowances, so replays, `409` and `422` answer as
  before. A key that would take the organization past the budget answers
  `429 invitation.keyed-batch-limit-reached`: nothing is created, sent, emitted or stored, and the
  key is not reserved. `details.nextAvailableAt` is the expiry of the (count - budget + 1)-th
  oldest record, read as the (budget - running)-th newest, in whole milliseconds rounded up; when
  reservations alone fill the budget, the lease (30 s) after the read, on the database clock, the
  contract's "short service-defined delay", which it keeps for running requests alone: a budget
  filled by stored outcomes and running batches together answers the stored expiry. A batch
  without the key
  never counts nor answers that code. All of this holds while `INVITATION_BATCH_BUDGET_ENFORCED`
  is on (see API).
- `GET /internal/v1/invitations/{invitationId}` reads an invitation of the organization in any
  state, for the owner and the admins: `pending` or `expired` by its expiry while unanswered, then
  `accepted`, `refused` or `revoked` as stored. `answeredAt` is set for an acceptance or a refusal,
  `revokedAt` for a revocation, from `answered_at`, which holds the instant that closed it; a
  revocation keeps the row with its status, so the three are stored, never inferred. The actor's
  role, the invitation and the instant that tells `pending` from `expired` (its
  `statement_timestamp()`) come from one statement at `READ COMMITTED`: an acceptance committed
  before the read is read as accepted, never as an expiry measured after it, and a request that
  waited for its connection is judged at the read. Every answer, refusals included, is `Cache-Control: private, no-store`, set by
  `installOrganizationAuthorityCachePolicy` before the guards and the validation; a `200` carries
  no `ETag` and is never conditional: an invitation becomes `expired` without
  a new `version`, so a tag derived from the version could validate a stale copy. The handler
  writes the body itself, so neither the kit's `EtagInterceptor` nor Express adds a tag or
  answers `304`.
- Received invitations use the current verified address from Identity. The local directory
  still tracks account existence and deletion. Acceptance and refusal check that the invitation
  still matches the address from Identity under the invitation lock. These routes require
  `IDENTITY_SERVICE_URL` and `ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK`; Identity must trust
  the matching Organization issuer before rollout.
- A cursor is unsigned: its id must be a UUID and its key the sort key of its list (an instant for
  the invitation lists), else `400 request.invalid`, the code of the contract. The kit answers a
  malformed cursor and a malformed `If-Match` with that code itself; this module answers it for
  the checks it makes on a decoded position.
- Every refusal answers a code the operation declares in `openapi/internal/organization-service.yaml`
  (`tests/organizations.int-spec.ts` checks each error response against it); a stale `If-Match`
  answers `412 request.version-mismatch` with `details.version`.
- The directory applies each part of an account by version; a directory entry is never deleted.
- A deleted account (`user.deleted.v1`) keeps its entry without name, search key nor address
  (checked by a constraint), is never synchronized again, has no verified address and so answers
  no invitation, and has no active membership: its removal and the forgetting commit together.
  Wherever it still appears, its name is "Former member" (`FORMER_MEMBER_NAME`, the wording of`
`user.deleted.v1`): today the sender of a pending invitation (`invitedBy.name`), in the pending list and
  in the invitations received.
- The pending invitations a deleted account sent stay pending, with their sender: the contract
  withdraws none, they belong to their organization, and an owner or an admin still revokes or
  resends them (a resend names the one who resends in its email).
- A deletion of an account that owns an organization here, which the contract excludes, is refused
  as a whole (`DeletedOwnerRefusal`): nothing is removed nor forgotten, no organization loses its
  owner. The delivery fails, is logged with the ids of the event, the account and the
  organizations, is retried on `DIRECTORY_REDELIVERY` and becomes a dead letter.
- The audit log (`openapi/internal/organization-service.yaml`, "Audit log"): an action of this
  service and its entry commit or roll back together; an entry is never changed, except for the
  names a deletion clears; the owner and the admins read and export it, decided from this module's
  members; an entry older than the retention of the organization's current plan (90 days, 730 on
  `enterprise`) is never answered and is deleted by the purge; a fact of billing-service is
  recorded once per event id; `ipAddress` comes only from the gateway's `X-Forwarded-For` and is
  `null` for the system and for billing-service.
- Never logged by this module: an address, a name, a token.
- A key of `POST /internal/v1/organization-creations` has at most one final answer, recorded with
  the creation or the refusal it answers, in the same transaction, and replayed with its status
  and body for 24 hours from the end of its lease, which follows its commit; another body under
  the key is refused (`422 idempotency.key-reused`) and never recorded. `Idempotency-Key-Status`
  is set only on the answers given at or after the replay lookup: never on a `401` or `403` of the
  guard, a `400` of validation, nor a `5xx`.

## Transactions

`DrizzleOrganizationsUnitOfWork` runs organization, member and invitation use cases in the kit's
transactions. It runs invitation acceptance and refusal in two (a read-only check, then the write).
The Search readers and the reader of the memberships of an account open their snapshots directly
with the kit's transaction runners:

- Tenant transaction of the organization of the token: reading and patching the organization,
  every member and invitation route. The membership of the actor, the change, its version check
  and its event commit together.
- `GET` and `QUERY /internal/v1/members` open a tenant `REPEATABLE READ READ ONLY` transaction for the
  permission check, the page, the filtered total and the counts by role.
- `GET /internal/v1/search-membership` opens a tenant `REPEATABLE READ READ ONLY` transaction and
  reads the active membership of the delegated user in the token's organization.
- The batches and the resends of an organization run one after the other: the check of the daily
  allowance locks the row of the organization (`select … for no key update`) until the end of the
  transaction, then counts the ledger, so two concurrent requests cannot both pass on the same
  remaining emails. The lock leaves the key of the organization alone: the foreign keys of
  concurrent inserts (an acceptance writing a membership) do not wait on it, while a patch of the
  organization (`for update`) waits for it and the reverse. Every writer of the ledger locks the
  organization before an invitation (the resend: organization, then the invitation), so the locks
  are always taken in that order. The count is a statement of its own after the lock, so it sees
  what the previous holder committed under READ COMMITTED, the isolation the kit's runners open; a
  runner opened at REPEATABLE READ would break the check. Creation takes the sender budget lock
  when it sends mail. It needs no tenant budget lock because its new organization is private to
  the transaction. A request waiting on the lock longer
  than the `lock_timeout` of the application role (5 s) fails with a 500.
- `GET /internal/v1/invitations/{invitationId}` opens a tenant `READ ONLY` transaction at
  `READ COMMITTED` and reads the actor's active membership, the invitation, its sender and the
  instant in one statement, from the membership: no row for the actor answers
  `organization-not-found`, a row without an invitation `invitation-not-found`.
- A keyed invitation batch runs in up to three tenant transactions. The first, short, settles the
  key once the role and the organization are checked: it reads the live row of the key with the
  actor's active membership, in one statement and without any lock, and checks the actor's role
  from that snapshot. A record answers its stored body to an equivalent batch, taking neither
  allowance lock; a reservation answers `409` to the same batch, still running; either answers
  `422` to another batch, and a member who lost the role answers `403`. A free key is reserved
  after a `for key share` lock on the organization, the lock the foreign key of the insert needs,
  taken under the normal lock timeout of the role (a long change of the organization is waited
  for), then under a `lock_timeout` of 100 ms, in a savepoint: a transaction advisory lock on the key, held
  only by reservations, serializes the requests that reserve one key (the second waits for the
  first's short reservation to commit, then settles as above); a row whose time ran out and that no
  transaction holds is taken over atomically (`for update skip locked`); a plain read keeps a row
  that is live or held by another transaction; only a key without any row gets an
  `insert … on conflict do nothing`. A wait that reaches the timeout rolls the savepoint back.
  When the key is not free, the request settles from a live row as above if one is committed by
  then; otherwise (another reservation in progress, a batch about to roll back past its lease, a
  takeover or a purge holding the expired row) it answers the retryable `409` whatever the body.
  The reservation step never waits on a batch, only on another reservation and never beyond
  100 ms. The first batch that reserves a key is the only one that runs. The reservation commits,
  and its lease (30 s from then, on the database clock) is the deadline of the batch, never
  renewed. The second transaction first reads that lease as committed, without a lock, and sets
  its `statement_timeout` and `idle_in_transaction_session_timeout` to the time left before the
  lease's end less a 5 s margin (`INVITATION_BATCH_COMMIT_MARGIN_MS`), each never above the
  session's own limits (the idle timeout never above its `statement_timeout` either, so a stalled
  batch idles no longer than a statement may run, 10 s with the role's defaults), and reports for
  each whether the lease or the role governs it (the lease only when strictly shorter: on a tie
  the role's limit governs, and a cancellation at it stays an internal error), and opts the
  transaction into the deferred trigger of `0014`; with no time left it answers the retryable
  `409`. It then runs the batch
  as without a key, deletes at most 10 other expired rows of the organization, never its own, and
  last turns the reservation into its record by its `lease_id`, in a statement that writes it only
  while `clock_timestamp()` is still the margin or more before the lease's end, an early refusal;
  the deferred trigger of `0014` checks the same again at COMMIT, so a COMMIT that comes too late
  (a pause of the service before it, a slow round trip) aborts the whole transaction, and the unit
  of work reports that server-confirmed rollback as `lease` (`timeoutOf`), which the batch answers
  with the same `409` (`tests/keyed-invitation-batch-budget.int-spec.ts`): otherwise the
  whole transaction rolls back and the request answers the retryable
  `409 idempotency.request-in-progress`, the answer for a lost lease, so the client may retry the
  same key, which runs again. A statement the server cancels on one of those timeouts while the
  work runs, before any commit, answers the same `409`, but only where the lease governs that
  timeout: the unit of work reports which timeout cancelled it (`timeoutOf`: `statement` for a
  `57014` whose message is PostgreSQL's `canceling statement due to statement timeout`, `idle`
  for `25P03`) only when the error is the very one the work of the last attempt threw, so the
  transaction is known to be rolled back; a failure of a retry's setup or of the commit is never
  attributed to an earlier attempt's work, and the lease's report is cleared before each
  attempt's `bound`. A timeout the role governs (shorter than the lease allows), an explicit cancel
  (`pg_cancel_backend`, also `57014`), a failure of the commit and any other database error stay
  an internal error. When the session ends on its idle timeout between two statements, `pg`
  reports the next statement as a lost connection without the `25P03`; the kit's transaction
  runner (`@cadenway/nest-common` 0.15.0) appends a `TransactionConnectionLostError` to the cause
  chain, which is read as `idle` only in phase `before-commit` with a `25P03` in the chain (the
  query in flight's own error, or the one the client emitted); in phase `commit-sent` the outcome
  is unknown and stays a `500`. A session ended after the work resolved (after the record, before
  COMMIT was sent) is read as `idle` as well, for the attempt whose work resolved last: a retry
  after it would need a retryable failure of that COMMIT, which a READ COMMITTED transaction (the
  only isolation this is accepted for) does not raise, the lease trigger taking no lock. The idle
  tests check that PostgreSQL ended the batch's backend (`pg_stat_activity`), so neither the
  early refusal of the record nor the trigger answers in their place. Telling a statement timeout from an
  explicit cancel rests on PostgreSQL's English message: the database must report messages in
  English to `organization_app` (`lc_messages` = `C`, which only a superuser sets, as
  `compose.dev.yaml` does and `deploy/compose.yaml` asks of cadenway-ops); under another language
  the message matches nothing and the cancellation stays a `500`, never a `409`.
  The invitations, their ledger entries, their `invitation.issued.v1`
  outbox rows and the record commit together, and any failure rolls them all back. A batch that
  does not commit, a refusal such as a `429` included, then deletes its reservation in a third
  transaction, best effort, so the key runs again at once; the end of the lease frees it
  otherwise. No step waits on a lock held by a batch in flight.
- The replay record budget is checked in the first transaction of a keyed batch, as one step with
  the reservation. Once the replay lookup found no live row, the transaction takes the
  `for key share` lock on the organization, then a transaction advisory lock on the reservations
  of the organization, tried without waiting (`pg_try_advisory_xact_lock`). It deletes, as
  cleanup, the organization's abandoned reservations, past their lease, that it can lock with
  `for update skip locked` (`invitation_batch_replays_reservation_index`), never waiting, a budget
  at a time until a delete takes fewer, at most ten times; a row another transaction holds (a
  batch about to roll back, a purge) is skipped. Then it counts in one statement, read up to the
  budget, its reservations under a live lease by the same partial index, and the expiries of its
  newest records, backward by `invitation_batch_replays_organization_expiry_index`; a reservation
  past its lease never counts. The cleanup and the count judge every lease and expiry at one
  instant, read once on the database clock at the start of the step and passed to both
  statements. Only then, within the budget, the 100 ms `lock_timeout` and the per-key lock of the
  reservation follow. A full budget reads the key's live row once more, in one statement under
  the lock (`findLive`): its record answers as a replay does (`200`, `403`, `404` or `422`), its
  reservation by its fingerprint (`409` or `422`), nothing the `429`. A refusal of the admission
  is answered once the transaction commits, so the abandoned reservations it deleted stay
  deleted. The organization lock is held only by these
  short reservation transactions, never by a batch, its record or its release. A
  request that finds it taken ends its transaction at once, so its pooled connection goes back,
  and tries again outside any transaction after a jittered pause (from 12.5 ms, doubling, capped
  at 200 ms), while its planned pauses add up to at most about 1 s
  (`KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS`); then it fails with the service's internal error,
  which the kit logs once, on the completion line of the 500, with the organization id and the
  attempts in its message and fields. Before it waits, each attempt reads the requested key's
  live row without a lock (`findLive`): its record answers as a replay does, its live
  reservation by its fingerprint; a reservation past its lease decides nothing, so the key waits,
  and the admission that follows reclaims it. With `INVITATION_BATCH_BUDGET_ENFORCED` off, the
  transaction takes the `for key share` lock and goes straight to the per-key reservation, as
  before the budget: no budget lock, no reclaim, no count. Concurrent new keys of one
  organization thus queue for milliseconds without holding connections, and a stalled holder
  never starves the pool, the readiness probe or another tenant
  (`tests/keyed-invitation-batch-budget.int-spec.ts`).
- The purge job runs in system transactions, a bounded exception: each one `delete` of at most 500
  expired replay records, chosen by expiry and skipping the rows a batch is deleting. They are
  opened by `DiscardableSystemTransactions` on the service's pool rather than by the kit's runner,
  so that a transaction given up on at its deadline has its connection destroyed; they never join
  an ambient transaction and are not retried by the runner.
- System transaction, the **bounded exceptions** of decision 9, each with explicit filters:
  - the creation of an organization: the organization does not exist before it and PostgreSQL
    assigns its id on insert, so no tenant transaction can hold it; it writes the rows of the new
    organization only (its owner, its invitations, its outbox rows, which the kit accepts in a
    system transaction) and reads the directory entry of the actor, held in share mode until it
    commits;
  - the list of the organizations of the actor: a read-only query filtered on `members.user_id`;
  - the invitations addressed to the actor: a read-only query filtered on the current verified
    address from Identity, provided the directory entry is active;
  - the first checks of an answer to an invitation: a read-only lookup of one invitation by id
    and of the actor's directory entry;
  - `GET /internal/v1/search-organizations`: a `REPEATABLE READ READ ONLY` export of at most 100
    active organization IDs per page up to the first snapshot's high-water UUID. Search and
    Identity use their own system actor and a token with a null organization;
  - `GET /internal/v1/users/{userId}/memberships`: a `REPEATABLE READ READ ONLY` page of at most
    101 rows (100 and a lookahead) of the active memberships of one account, filtered on
    `members.user_id` and `removed_at is null` (`members_user_organization_active_index`), after the
    organization ID of the cursor; Realtime uses its own system actor and a null organization;
  - the projection of the directory: one entry by its account id, in the transaction of the
    deduplicator;
  - the removal of a deleted account: its directory entry and its active memberships in every
    organization, filtered on the account (`members_user_organization_active_index`), locked by organization then
    id, with one `member.removed.v1` per organization, in the transaction of the deduplicator, since
    the event belongs to no organization and the kit opens no tenant transaction inside a system
    one.
- Tenant transaction of the organization of an invitation (`runInOrganizationOf`, which takes the
  stored invitation, never an id): the acceptance and the refusal lock the invitation and check its
  address and state again there, as the contract requires; the acceptance first holds the directory
  entry of the actor in share mode (no row-level security on it), then writes the membership and
  `member.joined.v1`.

- Audit log: every entry of an action is written in the transaction of that action, its tenant
  transaction or the system transaction of the creation and of a deleted account; the list and the
  export read in a tenant `REPEATABLE READ READ ONLY` transaction; a fact of billing-service in the
  tenant transaction of its delivery; the purge in system transactions, another bounded exception
  of decision 9: one read-only statement for the due organizations and its cursor, then, per
  organization, bounded `delete` statements past the retention of the applied plan, each 90-day
  batch under the seat admission lock with the applied plan read again (Billing, asked outside any
  transaction, can only veto it); the erasure of deleted accounts in system transactions of one
  bounded `update` each. Every
  audited use case holds the directory entries of the accounts it names first, in share mode.

- Invitation link: every write (creation, regeneration, disabling) runs in the tenant transaction
  of the token and takes, in this order, the scoped key of a keyed rotation (advisory), the actor's
  directory entry (share), the actor's active membership (share), then the slot of the organization
  (`FOR UPDATE`); the acceptance runs in the tenant transaction of the located organization and
  takes the actor's directory entry (share), the slot, the seat admission lock when it is on, then
  the account admission lock, before it inserts the membership; the acceptance of an invitation
  takes the directory entry, the invitation, the seat lock, then the account admission lock. A role
  change or a removal never takes the slot, so no lock order is reversed. The reading is one
  `REPEATABLE READ READ ONLY` snapshot. The inspection and the
  digest lookup of the acceptance are read-only system transactions filtered on the digest (a
  bounded exception of decision 9), and the purge of the replay records system transactions of at
  most 1,000 deletes each (`for update skip locked`), one after the other until one deletes fewer
  or 60 seconds have passed (each one discarded, its connection destroyed, at that deadline or at
  the job's abort); the hourly allowance of fresh keyed writes bounds what it must catch up.

- Transfer of ownership, in one global order: the directory entries named (share), the
  memberships, the organization (`FOR NO KEY UPDATE`, the request and the acceptance), then the
  transfer; the scoped key of a keyed request (advisory, tried without waiting, never a wait) is
  taken once the owner is checked, before the organization. This is the order of the logo
  writes (the actor's membership, then the organization `FOR UPDATE`) and of the role changes and
  removals (the memberships, then the transfer of the recipient; their audit insert checks the
  organization `FOR KEY SHARE`, which `FOR NO KEY UPDATE` never blocks), so none of them waits on a
  transfer in a cycle (`tests/ownership-transfer.int-spec.ts` overlaps a logo write's locks with an
  acceptance). The request locks both memberships `FOR UPDATE`, the owner's serializing the requests
  of one organization, then the organization, whose locked version `If-Match` is judged on; the
  cancellation locks the
  actor's membership in share mode; the refusal takes the directory entry, then the transfer. Each
  reads its instant once its locks are held. The reading is one `REPEATABLE READ READ ONLY`
  snapshot. A keyed request while the request of its key runs answers
  `409 idempotency.request-in-progress` at once. The invitation batches lock the organization
  `FOR NO KEY UPDATE` before the sender's membership (share), the reverse of the logo writes: a
  pre-existing order this change leaves as it is, whose rare deadlock the transaction runner retries.
  The lookup of a transfer by id and the
  received list are read-only system transactions filtered on the transfer or the account (bounded
  exceptions of decision 9); `RemoveDeletedUser` cancels in its system transaction, filtered on
  each removed membership.

- Deletion of an organization: see Deletion of an organization (API); its transitions take the
  lifecycle lock exclusive first (the writes of requests and the acceptances hold it shared, first),
  then the organization (`FOR NO KEY UPDATE`) before the deletion, the scheduling then the pending transfer,
  the invitation link slot and the pending invitations; the final deletion, the erasure, the owner's
  list, the location of a deletion and the tombstones are system transactions filtered on the
  claimed organization, the deletion or the account (bounded exceptions of decision 9).

Any failure rolls back the business rows, the audit entries and the outbox rows together
(`tests/organizations.int-spec.ts` proves it on the creation).
The keyed creation (`POST /internal/v1/organization-creations`) runs in two system transactions:
the first settles the key (replay, `409`, `422`) and, under the transaction advisory lock of the
actor's budget (`pg_try_advisory_xact_lock`, never waiting; a busy attempt ends its transaction
and tries again after a jittered pause, failing with a `500` past the wait of the invitation
batches), checks the window and the budget and commits a reservation with a 30-second lease. The
second is bounded by that lease (`statement_timeout` and `idle_in_transaction_session_timeout`),
runs the creation of `POST /internal/v1/organizations` in the savepoint `organization_creation`,
and turns the reservation into the record of the final answer last, only with 5 seconds of the
lease left; the deferred trigger `organization_creation_replays_record_within_lease` refuses a
later COMMIT. A creation that fails records nothing and deletes its reservation in a third, best
effort.

## Decisions

- Keyed creations of organizations (`@cadenway/contracts` 0.68.0) have a table of their own,
  `organization_creation_replays`, rather than a row of `invitation_batch_replays` or
  `request_replays`: both are scoped to an organization under a forced policy, and a creation has
  no organization before it commits. The key is scoped to the actor alone, a UUIDv7 whose instant
  bounds when a fresh key may run (one hour back, five minutes ahead), so a key cannot run a
  creation once its record may have been purged. The record and the creation commit in one
  transaction; a final refusal (`user.not-synchronized`, `organization.slug-taken`,
  `organization.slug-invalid`, `organization.slug-reserved`, `invitation.daily-limit-reached`) is
  recorded after a rollback to the savepoint `organization_creation`, so a unique violation of the
  address still records its answer. The replay record budget is 100 keyed creations per user,
  records plus running creations (`KEYED_ORGANIZATION_CREATION_BUDGET`): the contract leaves the
  number to the service; a person creates a handful of organizations, and 100 leaves room for every
  retry and refusal of normal use while it bounds what one account keeps (each record lists at
  most 50 invited addresses). Revise it here and in the policy together.

- Idempotent invitation batches (`@cadenway/contracts` 0.45.0 and 0.46.0) use a table of this module rather
  than the kit's `@Idempotent()` interceptor and `idempotency_keys`: the interceptor scopes a key to
  the organization only and replays before the handler runs, while the contract scopes it to the
  acting user too and requires the current authorization before any replay. The in-progress marker
  is a committed reservation of the key with a lease, not a lock: an earlier revision used a
  transaction advisory lock on the key and the fingerprint of the batch, so two different batches
  under one key took different locks and the later one could commit first, leaving the earlier one a
  `422`. A reservation is decided on the key alone, at once and before any effect, so the first
  batch that reserves a key is the only one that runs, and every other one learns at once: `409`
  for the same batch, `422` for another. The lease (30 s) covers a crash between the reservation
  and the batch, and is the batch's deadline: the batch never renews it, is bounded by it and
  stores its record only before it (see the Decision on deadlines below); a failed batch deletes
  its reservation itself, so the key runs again at once. Nothing
  waits on a batch in flight: a bounded wait (tried in an earlier revision) let the retries of one
  slow batch each hold one of the five pooled connections, starving the readiness probe and other
  tenants, so a retry that lands while the batch it repeats is still running answers the retryable
  `409` at once and replays on its next attempt. The 24 hours start at the
  insert of the record and are read on the database's `clock_timestamp()`, not on the clock of a
  replica nor at the start of the request, so the time a batch waited on its locks never shortens
  them; the allowances keep the clock of the service. The live read finds one row by its primary
  key, where the volatile function costs nothing, while the purges compare with
  `statement_timestamp()`, which PostgreSQL can use as an index range bound
  (`tests/invitation-idempotency.int-spec.ts` checks both plans).
- The replay record keeps a fingerprint of the batch rather than its addresses, which only the
  replayed body still lists.
- A keyed reservation waits on the organization row like every other write of the service: its
  `for key share` lock is taken under the normal lock timeout of the role, before the 100 ms
  `lock_timeout` of the key, since an organization profile update (which holds the row) is short
  and a request that gave up on it would answer a false `409` while nothing runs under its key. A
  distinct retryable code for contention on the parent row would need a contract change. Revisit
  with production lock-wait metrics.
- An expired reservation never decides a terminal answer: once its lease has run out, whoever holds
  its row (the batch running late, a takeover not committed yet for this very batch, a purge) and
  with which batch is unknown, so a request answers the retryable
  `409 idempotency.request-in-progress` whatever its body, and learns the outcome on a later try.
  Only a live reservation answers `409` or `422` by its fingerprint, and a committed record a replay
  or `422`. Safe over precise: a terminal `422` given to the equivalent retry of a takeover would
  make the client drop a batch that may run.
- A replay authorizes the actor from the snapshot of its record, read in one statement with the
  active membership and without a lock, while a fresh batch rechecks the role under a share lock on
  the membership before it plans anything. A replay creates no new effect: authorizing it against a
  snapshot that may predate a concurrent demotion by a moment only returns a result that already
  happened, while a blocking share lock let a stalled role change or removal (which holds the row
  exclusively) make every replay of that actor wait, each holding one of the five pooled
  connections, until the readiness probe and other tenants starved. Fresh batches create effects,
  so they keep the locked recheck.
- A replay record budget bounds the replay records (`@cadenway/contracts` 0.47.0, which replaces
  the earlier decision to admit keyed batches without a limit): a keyed batch whose addresses are
  all members or already invited sends no email, so the email allowance does not bound its record.
  The budget is 1,000 keyed batches per organization (`KEYED_INVITATION_BATCH_BUDGET`): ten times
  the 100 batches that send an email the daily allowance admits in 24 hours, so retries and
  batches without new addresses never meet it in normal use, while an organization keeps at most
  1,000 records of at most 50 addresses each. Revisit with production figures: the size of
  `invitation_batch_replays` per organization and how often the code is answered.
- The budget lock is a transaction advisory lock on the organization's reservations, placed
  between the existing `for key share` lock on the organization and the 100 ms per-key lock, whose
  order stays as decided above: the check and the reservation must be serialized per organization
  (two new keys checked on one snapshot would both pass at budget - 1), the organization row lock
  in a stronger mode (`for no key update`) would make reservations wait on the allowance lock that
  every batch and resend in flight holds, and a lock taken after the per-key lock would make the
  100 ms timeout of the key give a false `409` to requests that only queue for the organization.
  It is tried without waiting rather than under the role's 5 s lock timeout: a stalled holder
  would otherwise let a few requests of one organization take all five pooled connections, the
  starvation an earlier revision of the keyed batches met on a bounded wait.
- A keyed batch that still finds the budget lock taken after its bounded wait answers the
  service's internal error (a 500 the kit renders, which the gateway turns into its public
  `503 upstream.failed`), not a code of the contract: only a stalled database transaction keeps
  an admission's lock for a second, and an internal error says so truthfully, while
  `409 idempotency.request-in-progress` would claim a request of this key runs (none does) and
  `429 invitation.keyed-batch-limit-reached` would claim the budget is full (it was never read).
  Nothing was reserved, so the key runs on a later try. No contract change. The kit's completion
  line of the 500 is its only log: the error names the organization and the attempts, ids and
  counts only, so the stall is logged once.
- The budget ships behind `INVITATION_BATCH_BUDGET_ENFORCED`, off by default, because its `429`
  is a new code that a gateway without Cadenway/cadenway-api-gateway#60 would answer as a `503`;
  the switch decouples the release of this service from the gateway's. Off, the admission is
  skipped as a whole, the reclaim of abandoned reservations included: without a count, an
  abandoned reservation costs nothing until the purge job deletes it, as before the budget, and
  skipping it keeps the switched-off path exactly the one of the previous release, with no new
  lock nor delete under load.
- While the budget lock is taken, the requested key's live row is read before the request waits
  for it: a key that already has a live row needs no place, so its record or its running
  reservation answers at once rather than after a wait of a second that could end in a `500`
  for a batch that is in fact running or recorded.
- A keyed batch can never store its record after its lease, so a reservation past its lease is
  abandoned by construction: it never counts, and its fingerprint never decides an answer. Earlier revisions renewed the
  lease from the batch's first statement and let a slow batch commit past it, which left every
  reader guessing whether a reservation past its lease was still running: they counted held
  rows, probed row locks, read the budget twice and retried an uncertain refusal, and each guess
  left a corner (a purge holding a row, a snapshot between two reads, a lock probe racing a
  commit) where an answer was false. Now the lease committed with the reservation is the
  deadline: the batch's transaction is bounded by it (`statement_timeout` and
  `idle_in_transaction_session_timeout` set to the time left less the 5 s margin, since
  `transaction_timeout`, armed when a transaction starts, is not re-armed by a change inside it,
  checked on PostgreSQL 18.6), and its record is written, last, only while `clock_timestamp()`
  is still the margin before the lease's end; past it, the whole batch rolls back, nothing is sent
  or emitted (the outbox rows are in the same transaction), and the request answers the
  retryable `409 idempotency.request-in-progress`, the answer the service already gave for a
  lost lease, so the client retries the same key, which runs again. Renewal is gone: no reader
  needs the batch to hold its row any more, and a takeover or a purge may only touch a row past
  its lease, which no batch can still commit. A row past its lease that another transaction
  still holds (a batch about to roll back, a purge) keeps the per-key step's immediate retryable
  `409`, unchanged, because its row cannot be taken over until that transaction ends.
- The bound on overshoot is the commit itself, kept as a documented residual rather than closed:
  the record's `UPDATE` is the batch's last statement and runs only while the lease, as
  committed, has 5 s or more to run; until the commit is visible, every other snapshot still sees
  the reservation with that lease, so a reservation goes uncounted while its record may still
  land only if the commit becomes visible after the lease's end. The deferred trigger of `0014`
  checks the lease, with the margin, inside the COMMIT itself, so a COMMIT that starts late rolls
  the batch back. What remains is only the instant between that check and the commit becoming
  visible, a database stall inside the commit longer than the margin. (An earlier revision capped
  the idle timeout of the transaction at the time the lease left: relative to the last statement,
  it could still let a COMMIT start after the lease, and the trigger made it redundant.) An
  admission in that
  window may admit one key more than the budget, one per such stalled commit, until a record
  expires. Moving `expires_at` forward in that same `UPDATE` would not help, since no other
  snapshot sees it before the commit; counting expired reservations whose row is locked would
  count batches about to roll back and purges too, the ambiguity this design removed; and a
  commit's duration cannot be bounded from the client (the server does not cancel a commit in
  its critical section), so any mechanism keeps some such window.
- Enabling `INVITATION_BATCH_BUDGET_ENFORCED` must also wait until every replica that serves
  writes runs a release with the lease deadline (this one or later): a release before the budget
  admits keys without counting them, and the releases between the budget and the deadline renew
  a reservation's lease and may commit its record past it, which a counting replica would not
  see as running. During a rolling upgrade, keep the switch off until the last such replica is
  gone.
- Abandoned reservations are still deleted by the admission (ten deletes of a budget at most,
  committed with it, a refusal included), only to keep the table small between two ticks of the
  purge job: the count never depends on them.
- The reservations have their own partial index, `invitation_batch_replays_reservation_index`
  (`organization_id`, `expires_at`, `where state = 'reserved'`, `0013`), so the admission, under
  the organization lock, reads only reservations: on the `(organization_id, expires_at)` index,
  a burst of records expiring within the lease window was scanned and filtered out
  (`tests/keyed-invitation-batch-budget.int-spec.ts` checks the plans on such a mix). It is built
  concurrently after the migration transaction, as the outbox lease expiry index is, rather than
  by a plain `create index` in the migration, which would block the table's writes for the build.
- The budget is enforced only by releases that know it: during a rollout or a rollback, a previous
  release admits new keys without counting them; their records count from then on, and an
  organization may hold more than the budget until they expire, as the contract allows. The
  reported `nextAvailableAt` stays exact then, since it reads the newest records only.
- A purge call given up on at its deadline destroys its own connection on the client side rather
  than waiting for the server's timeouts (an earlier revision, on the kit's runner, which gives no
  handle on its connection) or terminating its backend from another connection: a connection stuck
  at the socket level never delivers the server's answer, so only a client-side destroy settles
  the call, and the skip that kept a second connection from joining it then held every later
  tick of the replica forever while expired records, which hold invited addresses, stayed. A
  second connection to terminate the first would also break the one-connection bound of the purge.
- A purge call cut short once started fails its tick rather than ending it as a budget stop: an
  earlier revision answered `null` for a stall in the checkout or the setup, which the tick read
  as its budget spent, so a replica whose every connection stalled completed its jobs while
  expired records stayed. The phase (`checkout`, `setup`, `delete`, `commit`, `rollback`) and the
  trigger go to a `warn` of the handler, with the backlog, and the queue's retry and dead letter
  apply: the job runtime already writes the error-level event of a last attempt, and logs only the
  name and message of an error, so a second `error` from the handler would double every exhausted
  job while the fields still could not reach the runtime's line. A commit cut short is logged as
  unconfirmed (`committed: 'unknown'`), not as no progress: its reply may be lost after the server
  committed, which a lost connection between the `COMMIT` and its answer (`transport`) shows too,
  and retrying is safe since a delete of expired rows is idempotent. The server's timeouts run 1 s
  past the client's deadline so the client always classifies the stall; a delete starts only with
  250 ms left, so a healthy tick never fails on a deadline it reached between two deletes.
- The discardable runner records the kit's two database histograms itself, under the kit's meter
  and with the kit's names, units and attributes, because `@cadenway/nest-common` (0.15.0 still) does not
  export its instruments; an export from the kit would replace that copy of its two histograms.
- Replay support is signalled by a route, not by a capability flag or a gateway switch: a keyed
  batch goes to `POST /internal/v1/invitation-batches`, which a release without replays does not
  serve, so a rolling deploy or a rollback can never run a keyed retry as a fresh batch (which
  would re-invite an address revoked meanwhile, send and charge again); the gateway turns that
  `404` into a retryable `503 upstream.unavailable`. The replay key holds no route: the primary key
  of `invitation_batch_replays`, which decides both the reservation and the record, is the
  organization, the actor and the digest of the key, so records written through the former route
  before the gateway moved keep replaying with no data migration.
- Reserved addresses (B19 of the webapp rebuild): a new code `organization.slug-reserved` rather
  than a reason on `organization.slug-invalid`, so that a client that only knows the latter never
  shows its length message for a reserved address. An address that becomes reserved after it was
  chosen is kept, and a patch may send it back unchanged; no migration renames it. Count such
  addresses in each environment before a release that reserves more.
- The decisions of P2b this module applies, from the plan of the phase (the user may revise them):
  1. Roles `owner`, `admin`, `member`, `guest`; one owner, the creator; the owner and the admins
     update the organization, invite, change roles and remove members; nobody changes the role of
     the owner or removes them, nobody becomes owner by a change of role; members read the member
     list, guests do not; pending invitations are visible to the owner and the admins only; this
     service decides it from its own data, the gateway never decides a role rule.
  2. This service owns organizations, members and invitations and emits the membership events,
     from which identity-service keeps its copy within seconds (decision 3 of the plan).
  3. A user directory projected from `user.signed-up.v1`, `user.email-verified.v1` and
     `user.profile-updated.v1` shows the names and addresses of the members (decision 4).
  4. Invitations last 7 days; a resend restarts them; acceptance requires the session whose
     verified address is the invited one, so the invitation id is not a capability and its event
     travels on `evt.`; an address already member or already invited is answered per address; the
     creation form may invite addresses as `member` in the same transaction (decision 5).
  5. A resource of another organization answers 404, never 403; the reads across organizations
     (my organizations, the invitations addressed to me, the directory, the memberships of an
     account for Realtime) run in the system runner
     with an explicit user filter, the bounded exceptions of Transactions (decision 9).
  6. The address is derived from the name as the mockup does and unique across organizations; a
     taken one answers 409 (decision 10).
- The creation appends its events in its system transaction, while
  `asyncapi/organization-service.yaml` says every event is appended "in the tenant transaction of
  that organization" (the kit accepts either). Nothing differs for a consumer; reported to
  cadenway-api-contracts to state the exception.
- One module, not five: see Purpose. The audit log is an area of this module rather than a module
  of its own because every audited action must record its entry in the transaction of that action,
  which a separate module could only join through a shared transaction port.
- The audit log (B11, `@cadenway/contracts` 0.51.0):
  - the retention follows the applied plan, the Billing projection or the legacy Free baseline
    without one, as the contract states, for the purge and the reads alike; Billing, asked live
    before each shortening batch, may only veto it, and the batch rechecks the applied plan and its
    version under the seat admission lock. Earlier revisions stored a Free baseline in the
    projection (a rollback hazard), then trusted Billing's answer alone (which could shorten the
    retention of a downgrade not applied yet); the veto keeps neither (see Audit log retention);
  - the entries of this service's own actions are dated by `clock_timestamp()` at their insert,
    after the locks of the change, so serialized changes keep the order they took effect in; the facts of billing-service keep their
    `occurredAt`;
  - the creation records `member.joined` for its owner and `invitation.issued` for each address it
    invites, as it publishes those events, besides `organization.created`;
  - the purge deletes past 730 days without asking and keeps entries younger than that while
    Billing does not answer: never an early deletion of an `enterprise` history, never an
    indefinite retention of personal data; it resumes after the organization handled last, a few
    batches per organization a visit, within a time budget, so no backlog nor slow Billing starves
    the others;
  - `user.deleted.v1` updates no audit entry: an update of every entry of the account across
    organizations is unbounded and would roll the deletion back on a timeout; the names are hidden
    at read time from the commit and cleared by the bounded erasure job, which has its own queue;
  - the CSV shows the former member label for an account the directory holds as deleted only, and "—" for
    a name never known;
  - the Billing facts are cut at the start of the log recorded by its migration, rather than by the
    deliver policy of the consumers (the kit offers `all` and `new` only), so a consumer created
    late still catches up the facts after the release and none before it;
  - account ids are stored lower-cased and checked, and the list and the export hide the names of a
    deleted account at read time, so neither a spelling nor a reconciliation still to run exposes
    them;
  - every audited use case holds the directory entries of the accounts it names before any other
    lock, the order the deletion of an account takes, rather than reading the names without a lock,
    which let an action overlapping a deletion record a name after its forgetting;
  - the period bounds and `occurredAt` keep the microseconds of `timestamptz`, and the CSV the
    fractional seconds of the recorded instant;
  - the CSV carries a UTF-8 byte order mark, as the export of the mockup does, so that a
    spreadsheet reads the accents; the contract names UTF-8 without saying either way;
  - the roles of the French CSV are the labels of the web application (the masculine form in the
    French catalog), which does not agree with a person the service does not know the gender of;
  - the export reads its entries (10,000 at most) in one snapshot before any byte, then streams their
    encoding with the backpressure of the response, rather than streaming from the database, so no
    pooled connection waits on the download of a client;
  - an `X-Forwarded-For` that is not exactly one address records `null` rather than a part of it.
- The invitation link (B12a, `@cadenway/contracts` 0.51.0):
  - the token is kept sealed (AES-256-GCM) rather than hashed only, because the contract lets the
    owner and the admins copy it again; it is found by a keyed digest (HMAC-SHA-256), so a database
    read alone neither reveals a token nor lets one be checked without the key;
  - the replay of a keyed rotation relies on a transaction advisory lock of its scoped key, taken
    first, not on a leased reservation as the invitation batches do. It is tried once
    (`pg_try_advisory_xact_lock`): a retry while its original runs answers
    `409 idempotency.request-in-progress` at once and replays on a later try. Earlier revisions
    answered that code for any lock timeout (which told a first creation waiting behind a disabling
    that its key was running), then polled the key lock for 5 s, which let a few retries of one
    stalled key hold the five pooled connections;
  - a domain-restricted join judges Identity's address only while the directory has applied no
    email change since the lookup (its version read before and under the share lock); otherwise
    it looks the address up again, so a change already applied here is never ignored;
  - the expiry of a link is judged at the instant read after the last lock of the join, the
    admission locks included;
  - the reading of the link and the role of its reader share one `REPEATABLE READ` snapshot: two
    `READ COMMITTED` statements could pass the role, then read a token rotated after a demotion;
  - a join by link and the acceptance of an invitation by the same account serialize on an
    account admission lock, rather than relying on the unique index of active memberships, which
    would answer the second one with an internal error;
  - the records of the link and of the transfers share `request_replays`, scoped by operation, and
    keep the answer itself rather than rebuilding it, as the contract asks for the original body;
  - the slot row is created on first use rather than backfilled, so organizations created by any
    release have one as soon as a write or an acceptance needs it;
  - the routes are served only with `INVITATION_LINK_SECRET`, since a replica without it could
    neither issue nor recognize a token; no other switch: the gateway already relays them.
- The transfer of ownership (B12b, `@cadenway/contracts` 0.51.0):
  - its expiry is read from `expires_at` rather than set by a job, since an expired transfer emits
    nothing; the stored status of an expired transfer stays `pending` until a newer request stores
    it as `expired`, which frees the partial unique index;
  - the memberships are locked before the organization, the order of the logo writes and of the
    member changes; the request needs no organization lock, since locking the owner's membership
    serializes the requests of an organization, and the acceptance locks it `FOR NO KEY UPDATE`
    only to move its version (earlier revisions locked it first, which could deadlock with a logo
    write or a role change);
  - every answer and request reads its instant once its locks are held, so a request that waited
    past an expiry is refused and the requests of one organization are dated in commit order; the
    latest transfer is found by its UUID v7, assigned by the database, not by a replica's clock;
  - the headers of a request are parsed at the boundary but judged after the owner authorization,
    and `If-Match` after the replay, as the contract orders the checks;
  - a transfer is valid only against the membership versions it was made against (or followed in
    this release), rather than from any switch state: a change by a release without transfers moves
    a version and makes the acceptance cancel the offer (`409 ownership-transfer.not-pending`,
    `details.status: cancelled`, with the cancellation event), while no replica's configuration can
    close other offers (an earlier revision kept a rollout row, which a replica restarted with the
    switch off could make close every pending offer);
  - the routes ship behind `OWNERSHIP_TRANSFERS_ENABLED`, off by default, because the contract
    allows serving them only once identity-service, task-service and realtime-gateway consume
    `organization.ownership-transferred.v1`, which this service cannot observe; off, they answer
    the `404` of an unserved route rather than a declared code, which the gateway turns into its
    retryable `503`;
  - `organizations.owner_user_id` follows the owner on acceptance, with the version of the
    organization, so the row keeps naming its owner.
- One module, not four: see Purpose.
- `organizations` carries its policy on `id` with the predicate of the kit, since its row is the
  organization; the other tenant tables use `organizationPolicy()`.
- The acceptance and the refusal run in the tenant transaction of the invitation's organization
  with `runWithOrganizationContext`, built from the organization of the stored invitation and the
  verified actor, never from a value of the request. The kit reserves that function for entry
  points other than HTTP; the contract requires the tenant transaction here, and a system write
  would drop row-level security, so this module takes the stricter of the two. Reported to
  cadenway-service-kit.
- An account that accepts an invitation of an organization it already belongs to keeps its
  membership: the invitation is accepted, no membership or event is added. The contract names no
  refusal for it, and the batch already answers `already-member`.
- A resend names the one who resends as the sender of the email (`actor` and `inviter` of
  `invitation.issued.v1`); `invitedBy` of the list stays the first sender.
- A new organization's default language is `fr`: the creation form asks none, and the example of
  the contract answers it.
- The outcome lists return the addresses trimmed and lowercased, the form every comparison uses.
- A member whose directory entry lacks a name, never expected, shows its address as its name; the
  sender of an invitation likewise, cut to the 120 characters of `inviter.name`.
- A malformed cursor or `If-Match` answers `400 request.invalid` from the kit itself since
  `@cadenway/nest-common` 0.6.0 (decision 5 of the P2b security follow-ups); this module no longer
  maps the former kit codes. The generated query validators of `@cadenway/contracts` 0.6.0 read
  `limit` from its text, so the module keeps only its splitting of `role`.
- Each invitation permits one resend an hour. Invitation emails consume both the organization's
  and the sender's independent budgets of 100 in any 24 hours. Creation invitations, new
  invitations and resends count together. An invitation batch or a creation requiring more
  emails than remain is refused as a whole. No-op addresses and an organization created without
  invitations consume no units.
  - The sender budget is serialized first with a transaction advisory lock keyed by verified user
    ID, followed by the organization row lock. Issue and resend then recheck the sender's role
    under a share lock on the active membership before taking any invitation row lock. Read committed
    transactions count previous committed sends after obtaining each lock. The invitation,
    both ledger entries and the outbox record commit together.
  - Resend refusal order remains found, pending, the hour, then the allowance. The refusal
    reports the smaller remaining allowance. If both allowances have the same remaining
    balance, it reports the later time that one place becomes available in both. `Retry-After`
    is calculated when responding from the indicated time.
  - Revoking and reinviting uses a different invitation ID and still consumes the shared
    sender and organization budgets.
- Role changes and removals lock the actor and target memberships in member ID order before
  making authorization decisions. The same row supplies both roles when the actor is the target.
- The account changes of P2c, decision 9 of its brief (the user may revise them):
  - `user.email-changed.v1` updates the address of the directory, verified, by the version of the
    account, like the other directory events;
  - `user.deleted.v1` removes every membership of the account, each with `member.removed.v1` from
    the system, and keeps the account as a former member shown as "Former member";
  - its pending invitations are kept, not revoked (see Invariants): `user.deleted.v1` and
    `openapi/internal/organization-service.yaml` list what this service does on a deletion, and
    withdrawing invitations is not part of it; a revocation emits nothing, so the organization
    would see them disappear without a trace; the open question of the contracts was what
    `inviter.name` shows, answered "Former member";
  - a deleted account is forgotten by the directory only: a removed membership keeps the id of the
    invitation it accepted, and that invitation keeps the address it was sent to, the record of the
    organization; the contract promises the forgetting of the directory, not of the invitations;
  - a verified address moves between accounts with `user.email-changed.v1` and comes free again
    with `user.deleted.v1`. The versions order the events of one account only, so while the change
    of the account that leaves an address is not applied yet (retried, or a dead letter), the
    account that takes it and the one that left it can both appear verified in the projection.
    Identity verifies one owner per address, and invitation reads and answers use that current
    proof. The directory allows the temporary duplicate so it can apply each account's events
    independently;
  - the deletion of an owner is refused and becomes a dead letter rather than applied without the
    owner membership: the event contradicts the contract, so identity-service and this service
    disagree on who owns the organization; applying it in part would hide that and leave an
    organization owned by an account nobody can sign in to, with no ownership transfer yet.
    Retrying cannot succeed until an operator settles the ownership, then replays the dead letter;
    until then the account keeps its memberships and its directory entry here, while
    identity-service has already revoked its sessions and tokens.
- The two-step verification of P2c-2, as `@cadenway/contracts` 0.8.0 describes it (the user may
  revise it):
  - the directory keeps `enabled` alone, by the version of the account like the other parts, in a
    part of its own (`two_step_verification_version`), so a two-step event never reorders the name
    or the address; the rest of the event is not read (data minimisation, see Events consumed);
  - the field is decided in the use cases from the role of the actor in this module's members
    (`seesTwoStepVerification`): the repositories always read it, and `toMemberViewFor` drops it
    for anyone but the owner and the admins, before the answer is built. The answer of a change of
    role carries it too, since `Member` says "present when the actor is the owner or an admin" and
    only they change a role (the role checked is the actor's before the change). Known limit: the
    repositories fill it for every reader, so a new use case that returns members must pass them
    through `toMemberViewFor` too, or it answers the flag to members;
  - a deleted account forgets its flag with its name and address: it has no membership left to
    show it on.
- `tests/organizations.int-spec.ts` proves every route, the isolation, the role rules, the
  invitation lifecycle, the invitation email limits (with two concurrent batches), the events in
  the stream, the directory projection from events published before the service started and their
  redelivery, and the rollback, on real PostgreSQL and NATS. `tests/account-changes.int-spec.ts`
  proves the change of address in the member list and the deletion of an account (memberships,
  events from the system, pending invitations and their resend, an acceptance during a deletion,
  redeliveries). `tests/directory-redelivery.int-spec.ts` proves the redelivery schedule of the
  directory consumers with a short schedule, and the deletion of an owner refused until its dead
  letter. `tests/two-step-verification.int-spec.ts` proves the flag of the directory in the order of
  the versions (an event published before the service started included), redeliveries and
  re-emissions without effect, that nothing but the flag is stored, and that the owner and the
  admins see it while a member does not and a guest reads no member.

- The deletion of an organization (`@cadenway/contracts` 0.56.0):
  - its state is denormalized on `organizations.lifecycle`, next to the version and the sequences
    each transition moves in the same row, so the access cut is one primary-key read and every list
    filters on a column of a row it already joins; `organization_deletions` keeps each deletion, the
    row a cancellation and the final deletion lock, always after the organization;
  - the access cut sits in `runInRequestOrganization`, the first statement of the tenant
    transaction of every request route, rather than in each use case, so a new route cannot miss
    it; the scheduling and the Billing event handlers opt out (`reachInactive`), the other tenant
    readers (proof, member names, automation recipients, logo, quota recipients) filter on the
    lifecycle in their own snapshot;
  - the final deletion and the erasure run in system transactions (the event of a deleted
    organization is appended there, as the removals of a deleted account), the tombstone dated by
    the `occurredAt` the outbox assigned, so the export and the event agree; the erasure is a
    separate, leased work row so a crash after the commit loses nothing and no event follows;
  - the cursor of the tombstones reuses `SEARCH_PROJECTION_CURSOR_SECRET`, bound to its own scope,
    rather than a new secret every environment would need before the consumers can wire their
    recovery;
  - `tests/organization-deletion.int-spec.ts` proves the checks and replays of the scheduling, the
    ended transfer and link, the access cut (routes, proof, lists, an invitation refused then
    accepted after the cancellation), the account fence, the cancellation and the token generation,
    the final deletion with its event, tombstone and export, and an erasure resumed after its lease.
