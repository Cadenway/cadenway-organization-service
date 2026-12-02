-- The last activity of each membership, from user.activity-recorded.v1: two nullable columns,
-- added without a default, so no row is rewritten, and a check that ties them. The table is locked
-- first, explicitly, under a 5 s lock_timeout: the migration touches no other table, so it cannot
-- deadlock halfway through, and a wait that times out (or a deadlock all the same) rolls the
-- transaction back whole and the migrator runs it again (src/migrate.ts), exiting with 75 after
-- five attempts. Every existing row has both columns null, so the check is added NOT VALID:
-- enforced for new and updated rows, without a scan while the table is locked.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
LOCK TABLE "members" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "last_active_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "activity_version" integer;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_activity_check" CHECK (("members"."last_active_at" is null and "members"."activity_version" is null) or ("members"."last_active_at" is not null and "members"."activity_version" >= 1)) NOT VALID;
