-- A keyed batch may store its record only while its lease, as its reservation committed it, has the
-- commit margin left, checked when the batch's transaction commits: a COMMIT that starts too late
-- rolls the whole batch back. Opt-in per transaction: only a writer that set
-- cadenway.invitation_batch_lease_enforced to 'on' for its transaction (bound() of the release that
-- knows the deadline) is checked, so a replica of an earlier release, during a rollout or after a
-- rollback, commits as it always did. The trigger argument is the margin in seconds, equal to
-- INVITATION_BATCH_COMMIT_MARGIN_MS (tests/invitation-batch-record-within-lease-migration.int-spec.ts
-- checks it).
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE FUNCTION "public"."require_invitation_batch_record_within_lease"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cadenway.invitation_batch_lease_enforced', true) = 'on'
    AND clock_timestamp() > OLD.expires_at - make_interval(secs => TG_ARGV[0]::double precision)
  THEN
    RAISE EXCEPTION 'The record of the invitation batch comes after its lease.'
      USING ERRCODE = 'P0001', CONSTRAINT = 'invitation_batch_replays_record_within_lease';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "invitation_batch_replays_record_within_lease"
AFTER UPDATE ON "public"."invitation_batch_replays"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.state = 'reserved' AND NEW.state = 'committed')
EXECUTE FUNCTION "public"."require_invitation_batch_record_within_lease"('5');
