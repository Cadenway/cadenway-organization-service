# Development and verification

[Documentation index](README.md) · [Repository overview](../.github/README.md) · [Repository instructions](../AGENTS.md)

## Bootstrap status

The application under `src/` runs on `@cadenway/nest-common` and `@cadenway/nest-messaging`: its
configuration is validated when the application is created, a failed start-up is one JSON line on
the standard error, it writes JSON log lines, starts OpenTelemetry before the application, requires
the internal token on every route but the health probes, connects to NATS as the `organization`
user, runs the outbox relay, and its readiness checks PostgreSQL and NATS. The migrations create
the tables of the service kit, owned by the platform module (`src/modules/platform/MODULE.md`), and
those of the organizations module (`src/modules/organizations/MODULE.md`): organizations, members,
invitations, the ledger of invitation emails and the user directory. The service serves the
internal routes of `openapi/internal/organization-service.yaml`, publishes the events of
`asyncapi/organization-service.yaml` through its outbox and consumes the account events of
identity-service. Later capabilities follow the target architecture in this guide.

The commands below are the documented workflow. Inspect the repository's actual manifests and files before running them, and report unavailable checks rather than inventing replacements. Run Git, pnpm, build, and test commands with this repository as the working directory, never from the parent workspace.

## Before making a change

- The `MODULE.md` of the module you touch, and `src/app.module.ts` for the module list.
- `@cadenway/contracts` (installed) and `../cadenway-api-contracts`: `openapi/internal/organization-service.yaml` and `asyncapi/organization-service.yaml`.
- The [repositories document](https://claude.ai/artifact/BPinmYxoF3mbK8w9BMB43N), section "cadenway-organization-service", and the data model of the [integration guide](https://claude.ai/artifact/CpJHVCiFfF9j3KbHQ2S1Et).
- The mockup screens this service serves: Organizations; Organization › General, Members, Audit log; the Share dialog.
- `package.json` for versions and scripts once the repository is bootstrapped. Do not restate
  versions elsewhere: a copy goes stale.

## Setup

Requirements: Node.js LTS and pnpm (versions in `package.json`), and Docker.

1. Clone this repository next to the other Cadenway repositories, flat, in one folder.
2. To run it with the rest of Cadenway, start the stack from `cadenway-ops`; it builds the sibling
   folders, this one included. Follow its `docs/development.md`:

   ```bash
   cd ../cadenway-ops/compose
   cp .env.example .env                        # once
   docker compose run --rm internal-token-keys # once: the key pairs of the internal token
   docker compose up -d
   ```

3. To work on this repository alone, against its own PostgreSQL and NATS:

   ```bash
   pnpm install
   cp .env.example .env                        # once
   docker compose -f compose.dev.yaml up -d --wait
   pnpm migration:run                          # as organization_migrator; again after a pull that adds one
   pnpm start:dev                              # http://localhost:3011/health/ready
   ```

   `compose.dev.yaml` gives PostgreSQL the two roles of cadenway-ops: `organization_migrator` owns the
   database and runs the DDL, `organization_app` runs the service under row-level security, with
   rights on the rows of `public` only (never on the `drizzle` schema of the migration journal).
   They are created on an empty volume; recreate an older one once with
   `docker compose -f compose.dev.yaml down --volumes`. When 5432 or 4222 is taken, start the stack
   with `DEV_POSTGRES_PORT` or `DEV_NATS_PORT` and change the URLs of `.env` to match.

   Its NATS has the authorization of the broker of cadenway-ops (`docs/messaging.md` there): a
   connection without a user is refused, and the `organization` user may publish the subjects of the
   entities this service owns (`evt.organization.>`, `evt.member.>`, `evt.invitation.>`,
   `evt.domain.>`), consume `EVENTS` through its durable consumers and subscribe to
   `_INBOX.organization.>` and `rebuild.organization.>` only.
   `nats-streams` runs the stream script of cadenway-ops with the `admin` user: it creates
   `EVENTS`, `EVENTS_RESTRICTED` and `EVENTS_DLQ` once NATS is healthy, checks them every minute
   and is healthy while they exist. The service never creates a stream and refuses to start
   without `EVENTS`. To look at the streams:
   `docker compose -f compose.dev.yaml exec nats-streams nats stream ls`.

`pnpm start:dev` loads `.env` and starts the process the way the image does:
`node --max-old-space-size=160 --import @cadenway/nest-common/register --import ./dist/telemetry.js`
before `dist/main.js`. The register entry point installs the OpenTelemetry module hooks without an
`ExperimentalWarning`, `telemetry.js` starts the SDK, and the heap cap keeps the old generation at
about 60 % of the 256M of the container. The two commands carry the same flags and change together.

## Configuration

Validated at start-up against the schema of `src/config/app-config.ts`, inside `runApplication`: a
missing or invalid variable stops the process with one JSON line whose `issues` name it, never its
value. `.env.example` holds a working local value for each;
[cadenway-ops](https://github.com/Cadenway/cadenway-ops) (`docs/service-environment.md`) says where
each value comes from on a server.

| Variable                              | Read by               | Value                                                                                                                                                             |
| ------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                | The service           | `3011`                                                                                                                                                            |
| `NODE_ENV`, `LOG_LEVEL`, `LOG_PRETTY` | The service           | `production`, `info` and `false` when unset                                                                                                                       |
| `DATABASE_URL`                        | The service           | Application role `organization_app`                                                                                                                               |
| `MIGRATION_DATABASE_URL`              | `src/migrate.ts` only | Migrator role `organization_migrator`; required once a migration exists. The GitOps agent passes it to the migration container only, never to the running service |
| `INTERNAL_TOKEN_AUDIENCE`             | The service           | `organization-service`                                                                                                                                            |
| `INTERNAL_TOKEN_TRUSTED_ISSUERS`      | The service           | One line of JSON: the public keys of each backend allowed to call it                                                                                              |
| `OTEL_EXPORTER_OTLP_ENDPOINT`         | `src/telemetry.ts`    | OTLP over HTTP; unset, nothing leaves the process                                                                                                                 |
| `NATS_URL`                            | The service           | `nats://` URL of the broker                                                                                                                                       |
| `NATS_USER`, `NATS_PASSWORD`          | The service           | User `organization` and its password; inbox prefix `_INBOX.organization`                                                                                          |

### Calling the service locally

Every route but `/health/*` requires an internal token. The key in `.env.example` is a placeholder
whose private half was discarded: the service starts, and every call answers 401. To call it, get a
key pair from cadenway-ops, never from this repository:

```bash
cd ../cadenway-ops/compose
docker compose run --rm internal-token-keys --print   # prints fresh pairs on the terminal only
```

Put the `API_GATEWAY_INTERNAL_TOKEN_PUBLIC_JWKS` value inside the array of
`INTERNAL_TOKEN_TRUSTED_ISSUERS` in `.env` (`{"api-gateway":[<value>]}`) and restart. Then sign a
token, valid 60 seconds, with the matching private key, from this repository's root:

```bash
PRIVATE_JWK='<API_GATEWAY_INTERNAL_TOKEN_PRIVATE_JWK>' node --input-type=module -e '
import { InternalTokenSigner } from "@cadenway/nest-common";
const signer = await InternalTokenSigner.create({
  issuer: "api-gateway",
  privateJwk: JSON.parse(process.env.PRIVATE_JWK),
});
console.log(await signer.sign("organization-service", {
  actor: { type: "user", id: "01938f6e-8a42-7d5b-b2c9-5e1f3a6d9c24" },
  organizationId: "01938f6e-6d1a-7c3e-9a51-2f0c4b8d7e10",
}));'
```

and send it as `Authorization: Bearer <token>`. Use a workstation key only: the keys of staging and
production stay in the secrets of cadenway-ops.

### Migrations

`pnpm migration:generate` writes the migrations from the `*.schema.ts` files of the modules
(`pnpm migration:generate --name <what_it_does>` names the file). drizzle-kit enables row-level
security on a table with a policy but never forces it: add
`ALTER TABLE "<table>" FORCE ROW LEVEL SECURITY;` to the generated file for every new tenant table
before it is merged, then never edit it again. `pnpm migration:run` builds and runs
`dist/migrate.js`, the command the GitOps agent runs in a one-off container before it starts a new
version; it connects as the migrator role of `MIGRATION_DATABASE_URL` and applies what the journal
does not list yet. After the schema transaction, the migrator keeps its advisory lock while the
`0022` tombstone sequence backfill copies values from surviving organization rows in system
transactions of at most 500 updates. Each batch commits separately; a restart resumes from null
values, and tombstones without a surviving row remain null. A legacy replica can still write a
null after the final pass: rerun the migrator after old replicas stop to recover any such value
whose organization row remains.

The migrator exits with one of these codes:

| Code | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Retry                                       |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 0    | Migrations applied, concurrent indexes finished, job queues provisioned                                                                                                                                                                                                                                                                                                                                                                                           | None needed                                 |
| 75   | `EX_TEMPFAIL`: the lock waits of the migration transaction or of a post-migration backfill or concurrent index finalization reached the migrator's `lock_timeout`, or lost a deadlock, on all five attempts (a long transaction held the table). A migration transaction that failed so committed nothing; after a post-migration step, the journal and any completed batches are committed, and a replaced index is kept. The job queues are not provisioned yet | Transient: run the migrator again unchanged |
| 1    | Any other failure: configuration, SQL, an index of an unexpected definition                                                                                                                                                                                                                                                                                                                                                                                       | Fix the cause first                         |

The migration transaction, which rolls back whole on such a failure (`0020` locks its table
first, under a 5 s `lock_timeout`), and the three finalizations return `75` after their retries.
The finalizations are the outbox lease expansion of
`0010` (its index and its two status checks, through `finishOutboxLeaseMigration` of the kit), the
reservation index of `0013` and the account and organization index of `0015` with the drop of the
index it replaces. Every step is idempotent, so the same revision finishes on a later run.

The deployment does not requeue `75` yet: the GitOps agent of cadenway-ops reports any nonzero exit
of the migration container as a failed migration, marks the commit failed and does not try it
again until a new commit (`docs/deployment.md` of cadenway-ops). A pending cadenway-ops change will
keep `75` apart and retry it. Until it ships, recover by hand once the long transaction has ended:
delete `/var/lib/cadenway-agent/<env>/failed` on the host, as the "Limits to know" section of that
document says, and the agent applies the same revision again on its next run.

The tables of the service kit reach the migrations through the platform module: the outbox,
processed-ids and versions tables of `@cadenway/nest-messaging/outbox` and `idempotency_keys` of
`@cadenway/nest-common/database` are re-exported from
`src/modules/platform/infrastructure/persistence/`. A kit version that changes one ships a note
in its changeset: upgrade the package, generate, review the new migration.

### Integration tests

`pnpm test:integration` needs Docker. `tests/service-wiring.int-spec.ts` starts PostgreSQL, NATS
and `nats-streams` from `compose.dev.yaml` as a throwaway Compose project on free ports (the data
of the dev stack is never touched), applies the migrations with `src/migrate.ts` as the migrator
role, and assembles the application as `main.ts` does, as `organization_app` and the NATS user
`organization`. It checks the ownership and forced row-level security of the kit tables, that the
application role reads and writes the rows of its organization only, runs no DDL and cannot touch
the migration journal of the `drizzle` schema, that the relay runs against an empty outbox, that
the broker enforces the permissions of cadenway-ops (the `organization` user reaches its own five
durable consumers only, by their exact names, so a handler without its grant cannot start), the
health routes (readiness 503 while NATS or PostgreSQL is down and from the start of a shutdown,
back to 200 once NATS returns) and the internal token. `tests/organizations.int-spec.ts` starts its own throwaway project the same way
(`tests/support/service-stack.ts`), publishes account events of identity-service with the NATS
command line before the service starts, and drives every internal route as the gateway would: the
role rules, the isolation between organizations and the forced row-level security of the business
tables, the invitation lifecycle, the invitation email limits (the hour between two sendings, the
100 emails of 24 hours, two concurrent batches), the events in `EVENTS`, the directory projection
with its redeliveries and the schedule of its consumers, and the rollback of a failed creation.
`tests/invitation-idempotency.int-spec.ts` drives the `Idempotency-Key` of the invitation batches on both routes
(replay, key reuse, a key held by another transaction or a dead one, concurrent retries of a
committed batch or racing an uncommitted one, concurrent equivalent and different batches, the
stored fingerprint,
authorization checked again, scoping to the user and the organization, a `429` not stored, the
rollback of a failed batch, the bounded purges of expired records, a burst drained in one tick,
the index plans of the purges, the required key of the keyed route and its shared namespace with
the former route) and the read of an invitation
in each state.
`tests/account-changes.int-spec.ts` follows the changes of address and the deletions of accounts
of identity-service to the member list, the memberships, `member.removed.v1` and the pending
invitations. `tests/directory-redelivery.int-spec.ts` gives the directory consumers a short
schedule and watches a failing event delivered again after each delay, then given up, and the
deletion of an owner refused until its dead letter. They move to the
fixtures of `@cadenway/nest-testing` once that package exports them.

## Minimum checks by change

The scripts below are this repository's contract. While the repository is being bootstrapped,
create them with these exact names; afterwards, use them and never an ad-hoc equivalent. Run the
narrowest check that covers the change first, then widen:

| Changed                         | Minimum check                                                |
| ------------------------------- | ------------------------------------------------------------ |
| Domain or use case code         | `pnpm test <module>`, then `pnpm test:coverage`              |
| Persistence, events, migrations | `pnpm test:integration <module>`                             |
| Routes                          | `pnpm test <module>/api` and the contract tests              |
| Any source                      | `pnpm format:check`, `pnpm lint`, `pnpm typecheck`           |
| Build or runtime configuration  | `pnpm build`, `docker compose -f compose.dev.yaml config -q` |
| Docs or agent instructions only | Scoped formatting and link review                            |

Report the commands you actually ran and their results; a check you did not run is reported as not
run.

## Full local quality gate

Run the commands below from this repository, in order, and stop at the first failure.
`pnpm quality` runs the package checks other than the integration suite and Compose validation.

```bash
pnpm format:check
pnpm test:lint
pnpm lint
pnpm typecheck
pnpm test:architecture
pnpm test:coverage
pnpm test:integration                    # PostgreSQL and NATS in Docker
pnpm build
docker compose -f compose.dev.yaml config -q
```

For a focused check, use `pnpm test "<path>"` for unit specs and
`pnpm test:integration "<path>"` for integration specs. Run both only when the path covers both
suites. Pass the path as one argument.

Report each command as passed, failed, not run or unavailable. When a test command runs,
include the executed count. Report `0 tests executed` as unverified even if the process exits
successfully. If a required dependency is unavailable, state what it prevented you from checking.

## Collaboration and release

- Trunk-based: work branches come from `main`, named `<type>/<lowercase-kebab-description>` with a
  type among `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`,
  `revert`; put the Cadenway task id first when there is one (`feat/cad-482-sso-screen`). Never an
  agent name as a prefix. Validate with `git check-ref-format --branch <name>`.
- Commits and PR titles follow Conventional Commits: `type(scope): subject`, English, imperative,
  lowercase subject, no trailing period, at most 100 characters; `!` only for a breaking change.
- Pull requests target `main` and are squash-merged after review and green CI. release-please opens the release pull request; its merge tags the version and publishes the image to GHCR, and deploys nothing. To deploy, run the deploy workflow of this repository (`.github/workflows/deploy.yml`) by hand with a released version and an environment (staging, or production after approval); it writes that version into cadenway-ops. Run it with an older version to roll back.
- Stage only the files of your task; preserve other people's changes in the working tree.

Keep credentials, private keys, decrypted environment files and Terraform state out of documentation and logs. Follow the hard limits in [AGENTS.md](../AGENTS.md); setup instructions do not authorize deployments or changes to real infrastructure.
