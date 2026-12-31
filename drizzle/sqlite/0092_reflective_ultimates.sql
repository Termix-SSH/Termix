CREATE TABLE `credential_change_hosts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`change_id` text NOT NULL,
	`host_id` integer NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`reason` text,
	`had_new_key` integer,
	`followed` integer,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`change_id`) REFERENCES `credential_changes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_credential_change_hosts_host` ON `credential_change_hosts` (`change_id`,`host_id`);--> statement-breakpoint
CREATE TABLE `credential_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` integer NOT NULL,
	`credential_name` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`phase` text DEFAULT 'moving' NOT NULL,
	`new_credential_id` integer,
	`old_credential_id` integer,
	`new_sync_id` text NOT NULL,
	`old_sync_id` text NOT NULL,
	`old_secret` text(65535),
	`new_secret` text(65535),
	`started_at` text NOT NULL,
	`ended_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_credential_changes_user` ON `credential_changes` (`user_id`);