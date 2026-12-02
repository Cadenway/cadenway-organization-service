---
paths:
  - 'src/**/*.events.ts'
  - 'src/**/*.handler.ts'
  - 'src/**/*.publisher.ts'
  - 'src/**/events/**'
---

# Events

- Under V2, put incoming events in `presentation/messaging/handlers/<event-family>/` and job
  handlers in `presentation/jobs/handlers/<job-family>/`.

- Event names: `<entity>.<past-tense-fact>.v<version>`; the payload is the AsyncAPI schema of the
  installed `@cadenway/contracts`.
- Publish only through the outbox of `@cadenway/nest-messaging`, in the use case transaction. Never a
  direct NATS client.
- Handlers deduplicate on the event id and call a use case; they never write another service's data.
- A shape change is a new version; the old one keeps being emitted until every consumer moved.
- Events emitted by this service: `organization.created.v1`, `organization.updated.v1`,
  `member.joined.v1`, `member.role-changed.v1`, `member.removed.v1`, `invitation.issued.v1`, `organization.ownership-transfer-requested.v1`, `organization.ownership-transfer-cancelled.v1`, `organization.ownership-transferred.v1`, `organization.deletion-scheduled.v1`, `organization.deletion-cancelled.v1`, `organization.deleted.v1`.
- Events consumed by this service: `user.signed-up.v1`, `user.email-verified.v1`,
  `user.profile-updated.v1`, `user.email-changed.v1`, `user.two-step-verification-changed.v1`, `user.activity-recorded.v1` when enabled,
  `user.deleted.v1`, `subscription.changed.v1` when the Billing projection is enabled, and
  `subscription.changed.v1`, `quota.threshold-reached.v1` and `quota.threshold-reached.v2` for the
  audit log when its Billing consumers are enabled.
- A new event starts in `asyncapi/` of cadenway-api-contracts.

## Review example

For example, an integration test for a changed consumer can deliver the same event twice and
assert a single business effect. For a write that emits an event, exercise a failed outbox write
and verify that the domain data rolls back with it.
