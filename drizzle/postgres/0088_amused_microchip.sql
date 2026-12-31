CREATE TABLE "host_source_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_id" integer NOT NULL,
	"machine_id" varchar(255) NOT NULL,
	"host_id" integer,
	"waiting" boolean DEFAULT false NOT NULL,
	"written" text,
	"gone_at" text,
	"created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE "host_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"config" text NOT NULL,
	"secrets" text,
	"auth_type" text NOT NULL,
	"credential_id" integer,
	"username" text,
	"folder" text,
	"placement" text NOT NULL,
	"keep_in_sync" boolean NOT NULL,
	"interval_minutes" integer NOT NULL,
	"on_gone" text NOT NULL,
	"scope" text,
	"last_sync_at" text,
	"last_status" text,
	"last_error" text,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updated_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "host_source_links" ADD CONSTRAINT "host_source_links_source_id_host_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."host_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_source_links" ADD CONSTRAINT "host_source_links_host_id_ssh_data_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."ssh_data"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_sources" ADD CONSTRAINT "host_sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_sources" ADD CONSTRAINT "host_sources_credential_id_ssh_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."ssh_credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_host_source_links_machine" ON "host_source_links" USING btree ("source_id","machine_id");--> statement-breakpoint
CREATE INDEX "idx_host_source_links_host" ON "host_source_links" USING btree ("host_id");--> statement-breakpoint
CREATE INDEX "idx_host_sources_user" ON "host_sources" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_host_sources_credential" ON "host_sources" USING btree ("credential_id");