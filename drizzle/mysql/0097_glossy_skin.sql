CREATE TABLE `credential_change_hosts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`change_id` varchar(255) NOT NULL,
	`host_id` int NOT NULL,
	`name` text NOT NULL,
	`position` int NOT NULL,
	`state` text NOT NULL DEFAULT ('waiting'),
	`reason` text,
	`had_new_key` boolean,
	`followed` boolean,
	`updated_at` text NOT NULL,
	CONSTRAINT `credential_change_hosts_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_credential_change_hosts_host` UNIQUE(`change_id`,`host_id`)
);
--> statement-breakpoint
CREATE TABLE `credential_changes` (
	`id` varchar(255) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`credential_id` int NOT NULL,
	`credential_name` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`phase` text NOT NULL DEFAULT ('moving'),
	`new_credential_id` int,
	`old_credential_id` int,
	`new_sync_id` text NOT NULL,
	`old_sync_id` text NOT NULL,
	`old_secret` text,
	`new_secret` text,
	`started_at` text NOT NULL,
	`ended_at` text,
	CONSTRAINT `credential_changes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `credential_change_hosts` ADD CONSTRAINT `credential_change_hosts_change_id_credential_changes_id_fk` FOREIGN KEY (`change_id`) REFERENCES `credential_changes`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `credential_changes` ADD CONSTRAINT `credential_changes_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_credential_changes_user` ON `credential_changes` (`user_id`);