CREATE TABLE "saved_schedules" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(255) NOT NULL,
	"item" varchar(255) NOT NULL,
	"timing" text NOT NULL,
	"next_run_at" text NOT NULL,
	"last_run_at" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "idx_saved_schedules_kind_item" ON "saved_schedules" USING btree ("kind","item");