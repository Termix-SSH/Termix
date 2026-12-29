CREATE TABLE "user_pictures" (
	"user_id" varchar(255) PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"data" text NOT NULL,
	"etag" text NOT NULL,
	"shown" boolean DEFAULT true NOT NULL,
	"updated_at" text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_pictures" ADD CONSTRAINT "user_pictures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;