-- The replay records of keyed creations hold the invited addresses of every user: only the system
-- transactions of the kit (app.system_access), in which the keyed creation and its purge run, read
-- or write them; a tenant transaction sees and changes none. FORCE applies the policy to the owner
-- too, as on every other table of this service, added by hand. Expand only: 0024 and this
-- migration ship in the same release, the only one that reads the table. Rollback: the previous
-- release never reads the table; to undo this migration alone, drop the policy
-- organization_creation_replays_system_isolation, then set NO FORCE and DISABLE ROW LEVEL SECURITY
-- on organization_creation_replays.
ALTER TABLE "organization_creation_replays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_creation_replays" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "organization_creation_replays_system_isolation" ON "organization_creation_replays" AS PERMISSIVE FOR ALL TO public USING (current_setting('app.system_access', true) = 'on') WITH CHECK (current_setting('app.system_access', true) = 'on');