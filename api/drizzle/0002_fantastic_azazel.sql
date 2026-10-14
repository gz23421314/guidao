CREATE TABLE `bugs` (
	`id` text PRIMARY KEY NOT NULL,
	`line_id` text NOT NULL,
	`project_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`reproduction` text DEFAULT '' NOT NULL,
	`severity` text DEFAULT 'medium' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`line_id`) REFERENCES `product_lines`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bugs_line_status_idx` ON `bugs` (`line_id`,`status`);--> statement-breakpoint
CREATE INDEX `bugs_project_id_idx` ON `bugs` (`project_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `parent_task_id` text REFERENCES tasks(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `requirement_id` text REFERENCES requirements(id);--> statement-breakpoint
ALTER TABLE `tasks` ADD `bug_id` text REFERENCES bugs(id);--> statement-breakpoint
CREATE INDEX `tasks_parent_task_id_idx` ON `tasks` (`parent_task_id`);--> statement-breakpoint
CREATE INDEX `tasks_requirement_id_idx` ON `tasks` (`requirement_id`);--> statement-breakpoint
CREATE INDEX `tasks_bug_id_idx` ON `tasks` (`bug_id`);