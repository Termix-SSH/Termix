CREATE TABLE `login_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`success` integer NOT NULL,
	`method` text NOT NULL,
	`ip_address` text NOT NULL,
	`device` text NOT NULL,
	`reason` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_login_history_user_id` ON `login_history` (`user_id`);