CREATE TABLE `release_bugs` (
	`release_id` text NOT NULL,
	`bug_id` text NOT NULL,
	PRIMARY KEY(`release_id`, `bug_id`),
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bug_id`) REFERENCES `bugs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `release_bugs_bug_idx` ON `release_bugs` (`bug_id`);--> statement-breakpoint
CREATE TABLE `release_tasks` (
	`release_id` text NOT NULL,
	`task_id` text NOT NULL,
	PRIMARY KEY(`release_id`, `task_id`),
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `release_tasks_task_idx` ON `release_tasks` (`task_id`);--> statement-breakpoint
CREATE TABLE `releases` (
	`id` text PRIMARY KEY NOT NULL,
	`line_id` text NOT NULL,
	`version` text NOT NULL,
	`release_date` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`line_id`) REFERENCES `product_lines`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `releases_line_date_idx` ON `releases` (`line_id`,`release_date`);