CREATE TABLE "audit_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"category" text NOT NULL,
	"action" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text,
	"target_type" text,
	"target_id" text,
	"target_label" text,
	"target_user_id" uuid,
	"ip_address" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_event_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_entries_category_check" CHECK ("audit_entries"."category" in ('organization', 'members', 'invitations', 'billing')),
	CONSTRAINT "audit_entries_action_check" CHECK ("audit_entries"."action" in ('organization.created', 'organization.updated', 'organization.logo-changed', 'ownership-transfer.requested', 'ownership-transfer.cancelled', 'organization.ownership-transferred', 'member.joined', 'member.role-changed', 'member.removed', 'invitation.issued', 'invitation.revoked', 'invitation-link.created', 'invitation-link.regenerated', 'invitation-link.disabled', 'subscription.changed', 'quota.threshold-reached')),
	CONSTRAINT "audit_entries_actor_check" CHECK ("audit_entries"."actor_type" in ('user', 'automation', 'git', 'system') and char_length("audit_entries"."actor_id") between 1 and 100 and ("audit_entries"."actor_name" is null or char_length("audit_entries"."actor_name") <= 120)),
	CONSTRAINT "audit_entries_target_check" CHECK (("audit_entries"."target_type" is null and "audit_entries"."target_id" is null and "audit_entries"."target_label" is null and "audit_entries"."target_user_id" is null) or ("audit_entries"."target_type" in ('organization', 'member', 'invitation', 'invitation-link', 'quota') and ("audit_entries"."target_id" is null or char_length("audit_entries"."target_id") <= 100) and ("audit_entries"."target_label" is null or char_length("audit_entries"."target_label") <= 254))),
	CONSTRAINT "audit_entries_ip_address_check" CHECK ("audit_entries"."ip_address" is null or char_length("audit_entries"."ip_address") between 1 and 45),
	CONSTRAINT "audit_entries_details_check" CHECK (jsonb_typeof("audit_entries"."details") = 'object'),
	CONSTRAINT "audit_entries_account_ids_check" CHECK (("audit_entries"."actor_type" <> 'user' or "audit_entries"."actor_id" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') and (not "audit_entries"."details" ? 'previousOwnerUserId' or "audit_entries"."details" ->> 'previousOwnerUserId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
);
--> statement-breakpoint
ALTER TABLE "audit_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_log_states" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purge_after_organization_id" uuid,
	CONSTRAINT "audit_log_states_single_row_check" CHECK ("audit_log_states"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" DROP CONSTRAINT "organization_seat_entitlements_version_check";--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entries_organization_occurred_index" ON "audit_entries" USING btree ("organization_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "audit_entries_organization_category_index" ON "audit_entries" USING btree ("organization_id","category","occurred_at","id");--> statement-breakpoint
CREATE INDEX "audit_entries_organization_actor_index" ON "audit_entries" USING btree ("organization_id","actor_id","occurred_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_entries_organization_source_event_unique" ON "audit_entries" USING btree ("organization_id","source_event_id") WHERE "audit_entries"."source_event_id" is not null;--> statement-breakpoint
CREATE INDEX "audit_entries_actor_user_index" ON "audit_entries" USING btree ("actor_id") WHERE "audit_entries"."actor_type" = 'user' and "audit_entries"."actor_name" is not null;--> statement-breakpoint
CREATE INDEX "audit_entries_target_user_index" ON "audit_entries" USING btree ("target_user_id") WHERE "audit_entries"."target_label" is not null;--> statement-breakpoint
CREATE INDEX "audit_entries_previous_owner_index" ON "audit_entries" USING btree (("details" ->> 'previousOwnerUserId')) WHERE ("audit_entries"."details" ->> 'previousOwnerName') is not null;--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" ADD CONSTRAINT "organization_seat_entitlements_version_check" CHECK ("organization_seat_entitlements"."version" between 0 and 9007199254740991);--> statement-breakpoint
CREATE POLICY "audit_entries_organization_isolation" ON "audit_entries" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
INSERT INTO "audit_log_states" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
