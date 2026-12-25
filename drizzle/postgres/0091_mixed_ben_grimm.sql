ALTER TABLE "ssh_data" ADD COLUMN "host_key_changed_at" text;--> statement-breakpoint
ALTER TABLE "ssh_data" ADD COLUMN "host_key_trusted_by" text;