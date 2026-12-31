CREATE TABLE "host_templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"name" text NOT NULL,
	"setup" text NOT NULL,
	"sync_id" varchar(255),
	"created_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updated_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "host_templates_sync_id_unique" UNIQUE("sync_id")
);
--> statement-breakpoint
ALTER TABLE "host_templates" ADD CONSTRAINT "host_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_host_templates_user_id" ON "host_templates" USING btree ("user_id");