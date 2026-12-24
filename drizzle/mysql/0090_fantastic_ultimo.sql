CREATE TABLE `saved_schedules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kind` varchar(255) NOT NULL,
	`item` varchar(255) NOT NULL,
	`timing` text NOT NULL,
	`next_run_at` text NOT NULL,
	`last_run_at` text,
	CONSTRAINT `saved_schedules_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_saved_schedules_kind_item` UNIQUE(`kind`,`item`)
);
