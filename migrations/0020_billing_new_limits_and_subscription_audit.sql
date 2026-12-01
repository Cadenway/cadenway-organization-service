-- The two checks are widened: every existing row satisfies the former, narrower one, so they are
-- added NOT VALID, enforced for new rows without scanning nor holding the tables during a scan.
CREATE TABLE "subscription_audit_cutovers" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"entitlement_version" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_audit_cutovers_version_check" CHECK ("subscription_audit_cutovers"."entitlement_version" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "subscription_audit_cutovers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription_audit_cutovers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_entries" DROP CONSTRAINT "audit_entries_action_check";--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" DROP CONSTRAINT "organization_seat_entitlements_limit_check";--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "subscription_entitlement_version" bigint;--> statement-breakpoint
ALTER TABLE "subscription_audit_cutovers" ADD CONSTRAINT "subscription_audit_cutovers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_action_check" CHECK ("audit_entries"."action" in ('organization.created', 'organization.updated', 'organization.logo-changed', 'ownership-transfer.requested', 'ownership-transfer.cancelled', 'organization.ownership-transferred', 'member.joined', 'member.role-changed', 'member.removed', 'invitation.issued', 'invitation.revoked', 'invitation-link.created', 'invitation-link.regenerated', 'invitation-link.disabled', 'subscription.changed', 'quota.threshold-reached', 'subscription.seats-changed', 'subscription.seat-change-scheduled', 'subscription.seat-change-cancelled', 'subscription.plan-change-scheduled', 'subscription.plan-change-cancelled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" ADD CONSTRAINT "organization_seat_entitlements_limit_check" CHECK ("organization_seat_entitlements"."seat_limit" between 1 and 9007199254740991) NOT VALID;--> statement-breakpoint
CREATE POLICY "subscription_audit_cutovers_organization_isolation" ON "subscription_audit_cutovers" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');