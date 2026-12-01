-- Widens the projected seat limit from 5 to 1 at least, the contract's minimum, so a Team seat
-- decrease below five applies. The table is locked first, explicitly, under a 5 s lock_timeout: the
-- migration touches no other table, so it cannot deadlock halfway through, and a wait that times out
-- (or a deadlock all the same) rolls the transaction back whole and the migrator runs it again
-- (src/migrate.ts), exiting with 75 after five attempts. Every existing row satisfies the former,
-- narrower check, so the new one is added NOT VALID: enforced for new rows, without a scan while the
-- table is locked.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
LOCK TABLE "organization_seat_entitlements" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" DROP CONSTRAINT "organization_seat_entitlements_limit_check";--> statement-breakpoint
ALTER TABLE "organization_seat_entitlements" ADD CONSTRAINT "organization_seat_entitlements_limit_check" CHECK ("organization_seat_entitlements"."seat_limit" between 1 and 9007199254740991) NOT VALID;