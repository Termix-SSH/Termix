CREATE TABLE `user_pictures` (
	`user_id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`data` text NOT NULL,
	`etag` text NOT NULL,
	`shown` integer DEFAULT true NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
