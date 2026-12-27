CREATE TABLE `app_users` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`email` varchar(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
	`google_sub` varchar(255) CHARACTER SET ascii COLLATE ascii_bin,
	`role` enum('admin','member') NOT NULL DEFAULT 'member',
	`drive_permission_id` varchar(255),
	`drive_access_state` enum('pending','granted','revoking','revoked','review') NOT NULL DEFAULT 'pending',
	`status` enum('active','blocked','removed') NOT NULL DEFAULT 'active',
	`admin_slot` tinyint GENERATED ALWAYS AS (CASE WHEN role='admin' THEN 1 ELSE NULL END) STORED,
	`auth_version` bigint unsigned NOT NULL DEFAULT 1,
	`recent_items` json,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `app_users_id` PRIMARY KEY(`id`),
	CONSTRAINT `app_users_email_unique` UNIQUE(`email`),
	CONSTRAINT `app_users_google_sub_unique` UNIQUE(`google_sub`),
	CONSTRAINT `app_users_admin_slot_unique` UNIQUE(`admin_slot`),
	CONSTRAINT `active_admin` CHECK(`app_users`.`role` <> 'admin' OR `app_users`.`status`='active')
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`drive_file_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
	`parent_drive_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
	`name` varchar(255) NOT NULL,
	`search_name` varchar(512) NOT NULL,
	`file_ext` varchar(255),
	`mime_type` varchar(255) NOT NULL,
	`is_folder` boolean NOT NULL DEFAULT false,
	`size_bytes` bigint NOT NULL DEFAULT 0,
	`is_trashed` boolean NOT NULL DEFAULT false,
	`is_starred` boolean NOT NULL DEFAULT false,
	`share_token` varchar(32) CHARACTER SET ascii COLLATE ascii_bin,
	`album_source_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
	`app_permission_id` varchar(255),
	`permission_state` varchar(24) NOT NULL DEFAULT 'private',
	`share_job` json,
	`auto_share_new` boolean NOT NULL DEFAULT false,
	`last_opened_at` datetime,
	`uploaded_at` datetime,
	`folder_color` char(7),
	`cover_drive_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
	`md5_checksum` char(32),
	`in_scope` boolean NOT NULL DEFAULT true,
	`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `files_id` PRIMARY KEY(`id`),
	CONSTRAINT `files_drive_file_id_unique` UNIQUE(`drive_file_id`),
	CONSTRAINT `files_share_token_unique` UNIQUE(`share_token`)
);
--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` tinyint NOT NULL,
	`drive_page_token` text,
	`scan_progress` json,
	`operation_progress` json,
	`thumb_month` char(7),
	`thumb_bytes` bigint unsigned NOT NULL DEFAULT 0,
	`updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `sync_state_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_extension` ON `files` (`in_scope`,`is_trashed`,`file_ext`);--> statement-breakpoint
CREATE INDEX `idx_duplicates` ON `files` (`md5_checksum`,`size_bytes`);--> statement-breakpoint
CREATE INDEX `idx_album` ON `files` (`album_source_id`,`permission_state`);--> statement-breakpoint
CREATE INDEX `idx_pending` ON `files` (`permission_state`);--> statement-breakpoint
CREATE INDEX `idx_parent_active` ON `files` (`is_trashed`,`parent_drive_id`,`is_folder` DESC,`created_at` DESC);