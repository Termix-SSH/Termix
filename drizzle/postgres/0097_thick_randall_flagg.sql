CREATE TABLE "credential_change_hosts" (
	"id" serial PRIMARY KEY NOT NULL,
	"change_id" varchar(255) NOT NULL,
	"host_id" integer NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"reason" text,
	"had_new_key" boolean,
	"followed" boolean,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credential_changes" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"credential_id" integer NOT NULL,
	"credential_name" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"phase" text DEFAULT 'moving' NOT NULL,
	"new_credential_id" integer,
	"old_credential_id" integer,
	"new_sync_id" text NOT NULL,
	"old_sync_id" text NOT NULL,
	"old_secret" text,
	"new_secret" text,
	"started_at" text NOT NULL,
	"ended_at" text
);
--> statement-breakpoint
ALTER TABLE "credential_change_hosts" ADD CONSTRAINT "credential_change_hosts_change_id_credential_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."credential_changes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credential_changes" ADD CONSTRAINT "credential_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_credential_change_hosts_host" ON "credential_change_hosts" USING btree ("change_id","host_id");--> statement-breakpoint
CREATE INDEX "idx_credential_changes_user" ON "credential_changes" USING btree ("user_id");