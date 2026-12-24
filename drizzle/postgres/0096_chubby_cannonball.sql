CREATE TABLE "trash_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'kept' NOT NULL,
	"parent_id" integer,
	"record_id" integer,
	"sync_id" text,
	"name" text NOT NULL,
	"detail" text,
	"folder" text,
	"deleted_by" text,
	"deleted_at" text NOT NULL,
	"payload" text
);
--> statement-breakpoint
ALTER TABLE "trash_items" ADD CONSTRAINT "trash_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_trash_items_user" ON "trash_items" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_trash_items_parent" ON "trash_items" USING btree ("parent_id");