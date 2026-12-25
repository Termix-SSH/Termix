CREATE TABLE `host_source_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`source_id` int NOT NULL,
	`machine_id` varchar(255) NOT NULL,
	`host_id` int,
	`waiting` boolean NOT NULL DEFAULT false,
	`written` text,
	`gone_at` text,
	`created_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `host_source_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_host_source_links_machine` UNIQUE(`source_id`,`machine_id`)
);
--> statement-breakpoint
CREATE TABLE `host_sources` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`config` text NOT NULL,
	`secrets` text,
	`auth_type` text NOT NULL,
	`credential_id` int,
	`username` text,
	`folder` text,
	`placement` enum('folder','group','parent') NOT NULL,
	`keep_in_sync` boolean NOT NULL,
	`interval_minutes` int NOT NULL,
	`on_gone` enum('keep','tag','delete') NOT NULL,
	`scope` text,
	`last_sync_at` text,
	`last_status` enum('ok','error'),
	`last_error` text,
	`fail_count` int NOT NULL DEFAULT 0,
	`created_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	`updated_at` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
	CONSTRAINT `host_sources_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `host_source_links` ADD CONSTRAINT `host_source_links_source_id_host_sources_id_fk` FOREIGN KEY (`source_id`) REFERENCES `host_sources`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `host_source_links` ADD CONSTRAINT `host_source_links_host_id_ssh_data_id_fk` FOREIGN KEY (`host_id`) REFERENCES `ssh_data`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `host_sources` ADD CONSTRAINT `host_sources_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `host_sources` ADD CONSTRAINT `host_sources_credential_id_ssh_credentials_id_fk` FOREIGN KEY (`credential_id`) REFERENCES `ssh_credentials`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_host_source_links_host` ON `host_source_links` (`host_id`);--> statement-breakpoint
CREATE INDEX `idx_host_sources_user` ON `host_sources` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_host_sources_credential` ON `host_sources` (`credential_id`);