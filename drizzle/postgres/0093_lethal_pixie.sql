CREATE TABLE "host_usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"host_id" integer NOT NULL,
	"last_used_at" text,
	"os" text
);
--> statement-breakpoint
CREATE TABLE "smart_folders" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"name" text NOT NULL,
	"rules" text NOT NULL,
	"sync_id" varchar(255),
	"created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updated_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "smart_folders_sync_id_unique" UNIQUE("sync_id")
);
--> statement-breakpoint
ALTER TABLE "ssh_data" ADD COLUMN "custom_fields" text;--> statement-breakpoint
ALTER TABLE "host_usage" ADD CONSTRAINT "host_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_usage" ADD CONSTRAINT "host_usage_host_id_ssh_data_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."ssh_data"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "smart_folders" ADD CONSTRAINT "smart_folders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_host_usage_user_host" ON "host_usage" USING btree ("user_id","host_id");--> statement-breakpoint
CREATE INDEX "idx_host_usage_host" ON "host_usage" USING btree ("host_id");--> statement-breakpoint
CREATE INDEX "idx_smart_folders_user_id" ON "smart_folders" USING btree ("user_id");