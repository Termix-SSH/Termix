CREATE TABLE `saved_schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`item` text NOT NULL,
	`timing` text NOT NULL,
	`next_run_at` text NOT NULL,
	`last_run_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_saved_schedules_kind_item` ON `saved_schedules` (`kind`,`item`);