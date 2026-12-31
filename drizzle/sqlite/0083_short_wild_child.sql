CREATE TABLE `host_source_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`machine_id` text NOT NULL,
	`host_id` integer,
	`waiting` integer DEFAULT false NOT NULL,
	`written` text,
	`gone_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `host_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `ssh_data`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_host_source_links_machine` ON `host_source_links` (`source_id`,`machine_id`);--> statement-breakpoint
CREATE INDEX `idx_host_source_links_host` ON `host_source_links` (`host_id`);--> statement-breakpoint
CREATE TABLE `host_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`config` text NOT NULL,
	`secrets` text,
	`auth_type` text NOT NULL,
	`credential_id` integer,
	`username` text,
	`folder` text,
	`placement` text NOT NULL,
	`keep_in_sync` integer NOT NULL,
	`interval_minutes` integer NOT NULL,
	`on_gone` text NOT NULL,
	`scope` text,
	`last_sync_at` text,
	`last_status` text,
	`last_error` text,
	`fail_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`credential_id`) REFERENCES `ssh_credentials`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_host_sources_user` ON `host_sources` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_host_sources_credential` ON `host_sources` (`credential_id`);