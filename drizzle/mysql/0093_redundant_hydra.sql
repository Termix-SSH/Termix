CREATE TABLE `host_usage` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`host_id` int NOT NULL,
	`last_used_at` text,
	`os` text,
	CONSTRAINT `host_usage_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_host_usage_user_host` UNIQUE(`user_id`,`host_id`)
);
--> statement-breakpoint
CREATE TABLE `smart_folders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`name` text NOT NULL,
	`rules` text NOT NULL,
	`sync_id` varchar(255),
	`created_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	`updated_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `smart_folders_id` PRIMARY KEY(`id`),
	CONSTRAINT `smart_folders_sync_id_unique` UNIQUE(`sync_id`)
);
--> statement-breakpoint
ALTER TABLE `ssh_data` ADD `custom_fields` text;--> statement-breakpoint
ALTER TABLE `host_usage` ADD CONSTRAINT `host_usage_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `host_usage` ADD CONSTRAINT `host_usage_host_id_ssh_data_id_fk` FOREIGN KEY (`host_id`) REFERENCES `ssh_data`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `smart_folders` ADD CONSTRAINT `smart_folders_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_host_usage_host` ON `host_usage` (`host_id`);--> statement-breakpoint
CREATE INDEX `idx_smart_folders_user_id` ON `smart_folders` (`user_id`);