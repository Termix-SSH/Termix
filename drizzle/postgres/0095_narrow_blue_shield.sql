ALTER TABLE "ssh_credentials" ADD COLUMN "secret_changed_at" text;--> statement-breakpoint
ALTER TABLE "ssh_credentials" ADD COLUMN "secret_reminder" text;--> statement-breakpoint
ALTER TABLE "ssh_credentials" ADD COLUMN "secret_reminder_sent_at" text;--> statement-breakpoint
-- A secret never edited since it was made is as old as the row. Else unknown.
UPDATE "ssh_credentials" SET "secret_changed_at" = "created_at" WHERE "updated_at" = "created_at";
