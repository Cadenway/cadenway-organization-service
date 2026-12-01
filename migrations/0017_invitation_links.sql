CREATE TABLE "invitation_links" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"link_id" uuid,
	"token_digest" text,
	"sealed_token" text,
	"role" text,
	"validity_days" integer,
	"allowed_email_domain" text,
	"created_by_user_id" uuid,
	"link_created_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_links_state_check" CHECK (("invitation_links"."link_id" is null and "invitation_links"."token_digest" is null and "invitation_links"."sealed_token" is null and "invitation_links"."role" is null and "invitation_links"."validity_days" is null and "invitation_links"."allowed_email_domain" is null and "invitation_links"."created_by_user_id" is null and "invitation_links"."link_created_at" is null and "invitation_links"."expires_at" is null) or ("invitation_links"."link_id" is not null and "invitation_links"."token_digest" is not null and "invitation_links"."sealed_token" is not null and "invitation_links"."role" is not null and "invitation_links"."validity_days" is not null and "invitation_links"."created_by_user_id" is not null and "invitation_links"."link_created_at" is not null and "invitation_links"."expires_at" is not null)),
	CONSTRAINT "invitation_links_role_check" CHECK ("invitation_links"."role" in ('member')),
	CONSTRAINT "invitation_links_validity_days_check" CHECK ("invitation_links"."validity_days" in (1, 7, 30)),
	CONSTRAINT "invitation_links_token_digest_check" CHECK ("invitation_links"."token_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "invitation_links_allowed_email_domain_check" CHECK ("invitation_links"."allowed_email_domain" = lower("invitation_links"."allowed_email_domain")),
	CONSTRAINT "invitation_links_version_check" CHECK ("invitation_links"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "invitation_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitation_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "request_replays" (
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"key_digest" text NOT NULL,
	"request_digest" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"response" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_replays_pkey" PRIMARY KEY("organization_id","actor_user_id","operation","key_digest"),
	CONSTRAINT "request_replays_operation_check" CHECK ("request_replays"."operation" in ('invitation-link.create', 'invitation-link.regenerate', 'ownership-transfer.request')),
	CONSTRAINT "request_replays_key_digest_check" CHECK ("request_replays"."key_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "request_replays_request_digest_check" CHECK ("request_replays"."request_digest" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "request_replays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "request_replays" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitation_links" ADD CONSTRAINT "invitation_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_replays" ADD CONSTRAINT "request_replays_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_links_link_id_unique" ON "invitation_links" USING btree ("link_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_links_token_digest_unique" ON "invitation_links" USING btree ("token_digest");--> statement-breakpoint
CREATE INDEX "request_replays_expiry_index" ON "request_replays" USING btree ("expires_at");--> statement-breakpoint
CREATE POLICY "invitation_links_organization_isolation" ON "invitation_links" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
CREATE POLICY "request_replays_organization_isolation" ON "request_replays" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');