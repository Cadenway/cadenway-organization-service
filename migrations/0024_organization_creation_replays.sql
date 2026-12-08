CREATE TABLE "organization_creation_replays" (
	"actor_user_id" uuid NOT NULL,
	"key_digest" text NOT NULL,
	"request_digest" text NOT NULL,
	"state" text NOT NULL,
	"lease_id" uuid,
	"answer" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_creation_replays_pkey" PRIMARY KEY("actor_user_id","key_digest"),
	CONSTRAINT "organization_creation_replays_key_digest_check" CHECK ("organization_creation_replays"."key_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "organization_creation_replays_request_digest_check" CHECK ("organization_creation_replays"."request_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "organization_creation_replays_state_check" CHECK (("organization_creation_replays"."state" = 'reserved' and "organization_creation_replays"."lease_id" is not null and "organization_creation_replays"."answer" is null) or ("organization_creation_replays"."state" = 'committed' and "organization_creation_replays"."lease_id" is null and "organization_creation_replays"."answer" is not null))
);
--> statement-breakpoint
CREATE INDEX "organization_creation_replays_actor_expiry_index" ON "organization_creation_replays" USING btree ("actor_user_id","expires_at");--> statement-breakpoint
CREATE INDEX "organization_creation_replays_expiry_index" ON "organization_creation_replays" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "organization_creation_replays_reservation_index" ON "organization_creation_replays" USING btree ("actor_user_id","expires_at") WHERE "organization_creation_replays"."state" = 'reserved';
--> statement-breakpoint
-- A keyed creation may record its final answer only while its lease, as its reservation committed
-- it, has the commit margin left, checked when the creation's transaction commits: a COMMIT that
-- starts too late rolls the whole creation back, the organization and its outbox rows included.
-- Opt-in per transaction, as 0014 does for invitation batches: only a writer that set
-- cadenway.organization_creation_lease_enforced to 'on' for its transaction is checked. The trigger
-- argument is the margin in seconds, equal to KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS
-- (tests/keyed-organization-creation.int-spec.ts checks it). Expand only: a new table, its function
-- and its trigger, which no previous release reads or writes.
CREATE FUNCTION "public"."require_organization_creation_record_within_lease"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cadenway.organization_creation_lease_enforced', true) = 'on'
    AND clock_timestamp() > OLD.expires_at - make_interval(secs => TG_ARGV[0]::double precision)
  THEN
    RAISE EXCEPTION 'The record of the organization creation comes after its lease.'
      USING ERRCODE = 'P0001', CONSTRAINT = 'organization_creation_replays_record_within_lease';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "organization_creation_replays_record_within_lease"
AFTER UPDATE ON "public"."organization_creation_replays"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.state = 'reserved' AND NEW.state = 'committed')
EXECUTE FUNCTION "public"."require_organization_creation_record_within_lease"('5');