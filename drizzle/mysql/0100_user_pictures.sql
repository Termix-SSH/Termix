CREATE TABLE `user_pictures` (
	`user_id` varchar(255) NOT NULL,
	`provider` text NOT NULL,
	`data` text NOT NULL,
	`etag` text NOT NULL,
	`shown` boolean NOT NULL DEFAULT true,
	`updated_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `user_pictures_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `user_pictures` ADD CONSTRAINT `user_pictures_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;