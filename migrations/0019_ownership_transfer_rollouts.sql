CREATE TABLE "ownership_transfer_rollouts" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ownership_transfer_rollouts_single_row_check" CHECK ("ownership_transfer_rollouts"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "ownership_transfer_rollouts" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
