CREATE TABLE "ownership_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"from_member_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"from_member_version" integer NOT NULL,
	"to_member_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"to_member_version" integer NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"requested_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ownership_transfers_status_check" CHECK ("ownership_transfers"."status" in ('pending', 'expired', 'accepted', 'declined', 'cancelled')),
	CONSTRAINT "ownership_transfers_reason_check" CHECK (("ownership_transfers"."status" = 'cancelled') = ("ownership_transfers"."reason" is not null)),
	CONSTRAINT "ownership_transfers_answered_check" CHECK (("ownership_transfers"."status" in ('accepted', 'declined', 'cancelled')) = ("ownership_transfers"."answered_at" is not null)),
	CONSTRAINT "ownership_transfers_parties_check" CHECK ("ownership_transfers"."from_member_id" <> "ownership_transfers"."to_member_id" and "ownership_transfers"."from_user_id" <> "ownership_transfers"."to_user_id"),
	CONSTRAINT "ownership_transfers_version_check" CHECK ("ownership_transfers"."version" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "ownership_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ownership_transfers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_from_member_id_members_id_fk" FOREIGN KEY ("from_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_to_member_id_members_id_fk" FOREIGN KEY ("to_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ownership_transfers_organization_pending_unique" ON "ownership_transfers" USING btree ("organization_id") WHERE "ownership_transfers"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ownership_transfers_organization_index" ON "ownership_transfers" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "ownership_transfers_recipient_pending_index" ON "ownership_transfers" USING btree ("to_user_id","requested_at","id") WHERE "ownership_transfers"."status" = 'pending';--> statement-breakpoint
CREATE POLICY "ownership_transfers_organization_isolation" ON "ownership_transfers" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');