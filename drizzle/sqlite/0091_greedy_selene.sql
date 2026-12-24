CREATE TABLE `trash_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`state` text DEFAULT 'kept' NOT NULL,
	`parent_id` integer,
	`record_id` integer,
	`sync_id` text,
	`name` text NOT NULL,
	`detail` text,
	`folder` text,
	`deleted_by` text,
	`deleted_at` text NOT NULL,
	`payload` text(4294967295),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_trash_items_user` ON `trash_items` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_trash_items_parent` ON `trash_items` (`parent_id`);