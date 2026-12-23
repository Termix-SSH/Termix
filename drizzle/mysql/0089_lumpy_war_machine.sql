CREATE TABLE `login_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`created_at` text NOT NULL,
	`success` boolean NOT NULL,
	`method` text NOT NULL,
	`ip_address` text NOT NULL,
	`device` text NOT NULL,
	`reason` text,
	CONSTRAINT `login_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `login_history` ADD CONSTRAINT `login_history_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_login_history_user_id` ON `login_history` (`user_id`);