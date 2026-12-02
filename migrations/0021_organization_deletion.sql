-- The deletion of an organization. The three tables it touches are locked first, explicitly and in
-- one order, under a 5 s lock_timeout, so the migration cannot deadlock halfway through; a wait that
-- times out rolls the transaction back whole and the migrator runs it again (src/migrate.ts). The
-- new columns of `organizations` have constant defaults (no rewrite), and the new or widened checks
-- hold for every existing row, so they are added NOT VALID: enforced for new rows, without a scan
-- while the tables are locked.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
LOCK TABLE "organizations", "audit_entries", "request_replays" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TABLE "deleted_organizations" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"deletion_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "deleted_organizations_name_check" CHECK (char_length("deleted_organizations"."name") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "organization_deletions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"status" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"delete_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_deletions_status_check" CHECK ("organization_deletions"."status" in ('pending', 'cancelled', 'completed')),
	CONSTRAINT "organization_deletions_ended_check" CHECK (("organization_deletions"."status" = 'pending') = ("organization_deletions"."ended_at" is null)),
	CONSTRAINT "organization_deletions_delete_at_check" CHECK ("organization_deletions"."delete_at" > "organization_deletions"."scheduled_at")
);
--> statement-breakpoint
ALTER TABLE "organization_deletions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_deletions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_erasures" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "organization_erasures_attempts_check" CHECK ("organization_erasures"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_entries" DROP CONSTRAINT "audit_entries_action_check";--> statement-breakpoint
ALTER TABLE "request_replays" DROP CONSTRAINT "request_replays_operation_check";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "lifecycle" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "deletion_sequence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "api_token_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_deletions" ADD CONSTRAINT "organization_deletions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deleted_organizations_deleted_index" ON "deleted_organizations" USING btree ("deleted_at","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_deletions_organization_pending_unique" ON "organization_deletions" USING btree ("organization_id") WHERE "organization_deletions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "organization_deletions_due_index" ON "organization_deletions" USING btree ("delete_at","id") WHERE "organization_deletions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "organization_deletions_owner_pending_index" ON "organization_deletions" USING btree ("owner_user_id","delete_at","id") WHERE "organization_deletions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "organization_deletions_organization_index" ON "organization_deletions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "organization_erasures_pending_index" ON "organization_erasures" USING btree ("recorded_at","organization_id") WHERE "organization_erasures"."completed_at" is null;--> statement-breakpoint
-- invitations_organization_answered_index (organization_id, id) where status <> 'pending' is built
-- concurrently, without blocking the writes of invitations, by finishInvitationOrganizationIndex in
-- src/migrate.ts, once this transaction commits.
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_action_check" CHECK ("audit_entries"."action" in ('organization.created', 'organization.updated', 'organization.logo-changed', 'ownership-transfer.requested', 'ownership-transfer.cancelled', 'organization.ownership-transferred', 'organization.deletion-scheduled', 'organization.deletion-cancelled', 'member.joined', 'member.role-changed', 'member.removed', 'invitation.issued', 'invitation.revoked', 'invitation-link.created', 'invitation-link.regenerated', 'invitation-link.disabled', 'subscription.changed', 'quota.threshold-reached')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_lifecycle_check" CHECK ("organizations"."lifecycle" in ('active', 'deletion-scheduled', 'deleted')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_deletion_sequence_check" CHECK ("organizations"."deletion_sequence" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_api_token_generation_check" CHECK ("organizations"."api_token_generation" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "request_replays" ADD CONSTRAINT "request_replays_operation_check" CHECK ("request_replays"."operation" in ('invitation-link.create', 'invitation-link.regenerate', 'ownership-transfer.request', 'organization-deletion.schedule')) NOT VALID;--> statement-breakpoint
CREATE POLICY "organization_deletions_organization_isolation" ON "organization_deletions" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');