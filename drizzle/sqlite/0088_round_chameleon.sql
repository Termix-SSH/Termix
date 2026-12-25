CREATE TABLE `host_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`host_id` integer NOT NULL,
	`last_used_at` text,
	`os` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `ssh_data`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_host_usage_user_host` ON `host_usage` (`user_id`,`host_id`);--> statement-breakpoint
CREATE INDEX `idx_host_usage_host` ON `host_usage` (`host_id`);--> statement-breakpoint
CREATE TABLE `smart_folders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`rules` text NOT NULL,
	`sync_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `smart_folders_sync_id_unique` ON `smart_folders` (`sync_id`);--> statement-breakpoint
CREATE INDEX `idx_smart_folders_user_id` ON `smart_folders` (`user_id`);--> statement-breakpoint
ALTER TABLE `ssh_data` ADD `custom_fields` text;