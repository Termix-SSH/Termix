CREATE TABLE `trash_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`kind` text NOT NULL,
	`state` text NOT NULL DEFAULT ('kept'),
	`parent_id` int,
	`record_id` int,
	`sync_id` text,
	`name` text NOT NULL,
	`detail` text,
	`folder` text,
	`deleted_by` text,
	`deleted_at` text NOT NULL,
	`payload` longtext,
	CONSTRAINT `trash_items_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `trash_items` ADD CONSTRAINT `trash_items_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_trash_items_user` ON `trash_items` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_trash_items_parent` ON `trash_items` (`parent_id`);