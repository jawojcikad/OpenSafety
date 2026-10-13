CREATE TABLE `answers` (
	`id` text PRIMARY KEY NOT NULL,
	`inspection_id` text NOT NULL,
	`item_id` text NOT NULL,
	`value` text,
	`compliant` integer,
	`na` integer DEFAULT false NOT NULL,
	`note` text,
	`photo_ids` text,
	`client_updated_at` integer NOT NULL,
	`user_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`inspection_id`) REFERENCES `inspections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answers_inspection_item_idx` ON `answers` (`inspection_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `answers_inspection_idx` ON `answers` (`inspection_id`);--> statement-breakpoint
CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`hash` text NOT NULL,
	`scopes` text NOT NULL,
	`service_account` integer DEFAULT false NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	`last_used_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `api_tokens_org_idx` ON `api_tokens` (`org_id`);--> statement-breakpoint
CREATE INDEX `api_tokens_prefix_idx` ON `api_tokens` (`prefix`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`user_id` text,
	`actor_name` text NOT NULL,
	`action` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text,
	`summary` text NOT NULL,
	`meta` text,
	`ip` text,
	`request_id` text,
	`org_id` text,
	`hash` text,
	`prev_hash` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `audit_log` (`entity`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_user_idx` ON `audit_log` (`user_id`);--> statement-breakpoint
CREATE INDEX `audit_action_idx` ON `audit_log` (`action`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`user_id` text NOT NULL,
	`body` text NOT NULL,
	`kind` text DEFAULT 'comment' NOT NULL,
	`org_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `comments_issue_idx` ON `comments` (`issue_id`);--> statement-breakpoint
CREATE INDEX `comments_org_idx` ON `comments` (`org_id`);--> statement-breakpoint
CREATE TABLE `inspections` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`template_id` text NOT NULL,
	`template_version` integer DEFAULT 1 NOT NULL,
	`site_id` text NOT NULL,
	`inspector_id` text NOT NULL,
	`assignee_id` text,
	`status` text DEFAULT 'in_progress' NOT NULL,
	`snapshot` text NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`answered_count` integer DEFAULT 0 NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`score` real,
	`max_score` real,
	`compliance_pct` real,
	`has_critical_fail` integer DEFAULT false NOT NULL,
	`notes` text,
	`scheduled_for` integer,
	`started_at` integer NOT NULL,
	`submitted_at` integer,
	`closed_at` integer,
	`duration_sec` integer,
	`client_id` text,
	`org_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`inspector_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inspections_code_idx` ON `inspections` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `inspections_client_idx` ON `inspections` (`client_id`);--> statement-breakpoint
CREATE INDEX `inspections_site_idx` ON `inspections` (`site_id`);--> statement-breakpoint
CREATE INDEX `inspections_status_idx` ON `inspections` (`status`);--> statement-breakpoint
CREATE INDEX `inspections_inspector_idx` ON `inspections` (`inspector_id`);--> statement-breakpoint
CREATE INDEX `inspections_submitted_idx` ON `inspections` (`submitted_at`);--> statement-breakpoint
CREATE INDEX `inspections_org_idx` ON `inspections` (`org_id`);--> statement-breakpoint
CREATE TABLE `issues` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`severity` text DEFAULT 'medium' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`category` text,
	`site_id` text NOT NULL,
	`inspection_id` text,
	`answer_id` text,
	`item_id` text,
	`prompt` text,
	`photo_ids` text,
	`assignee_id` text,
	`due_date` integer,
	`root_cause` text,
	`immediate_action` text,
	`user_id` text NOT NULL,
	`resolved_at` integer,
	`resolution_note` text,
	`verified_at` integer,
	`verified_by` text,
	`closed_at` integer,
	`client_id` text,
	`org_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`inspection_id`) REFERENCES `inspections`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`verified_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issues_code_idx` ON `issues` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `issues_client_idx` ON `issues` (`client_id`);--> statement-breakpoint
CREATE INDEX `issues_site_idx` ON `issues` (`site_id`);--> statement-breakpoint
CREATE INDEX `issues_status_idx` ON `issues` (`status`);--> statement-breakpoint
CREATE INDEX `issues_severity_idx` ON `issues` (`severity`);--> statement-breakpoint
CREATE INDEX `issues_assignee_idx` ON `issues` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `issues_due_idx` ON `issues` (`due_date`);--> statement-breakpoint
CREATE INDEX `issues_org_idx` ON `issues` (`org_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`run_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 5 NOT NULL,
	`locked_by` text,
	`locked_at` integer,
	`result` text,
	`last_error` text,
	`dedupe_key` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `jobs_dispatch_idx` ON `jobs` (`status`,`run_at`);--> statement-breakpoint
CREATE INDEX `jobs_org_idx` ON `jobs` (`org_id`);--> statement-breakpoint
CREATE INDEX `jobs_kind_idx` ON `jobs` (`kind`);--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'inspector' NOT NULL,
	`role_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`notifications` text,
	`invited_by` text,
	`created_at` integer NOT NULL,
	`last_active_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_org_user_idx` ON `memberships` (`org_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `memberships_user_idx` ON `memberships` (`user_id`);--> statement-breakpoint
CREATE INDEX `memberships_org_idx` ON `memberships` (`org_id`);--> statement-breakpoint
CREATE TABLE `mfa_factors` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text,
	`method` text DEFAULT 'totp' NOT NULL,
	`secret` text NOT NULL,
	`label` text,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mfa_user_idx` ON `mfa_factors` (`user_id`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`plan` text DEFAULT 'starter' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`isolation_mode` text DEFAULT 'shared' NOT NULL,
	`instance_schema` text,
	`instance_database` text,
	`data_region` text DEFAULT 'eu-central-1' NOT NULL,
	`default_locale` text DEFAULT 'en' NOT NULL,
	`default_timezone` text DEFAULT 'UTC' NOT NULL,
	`contact_name` text,
	`contact_email` text,
	`branding` text,
	`limits` text,
	`features` text,
	`settings` text,
	`trial_ends_at` integer,
	`suspended_at` integer,
	`purge_scheduled_at` integer,
	`purged_at` integer,
	`user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_idx` ON `organizations` (`slug`);--> statement-breakpoint
CREATE INDEX `organizations_status_idx` ON `organizations` (`status`);--> statement-breakpoint
CREATE INDEX `organizations_plan_idx` ON `organizations` (`plan`);--> statement-breakpoint
CREATE TABLE `roles` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`permissions` text NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `roles_org_idx` ON `roles` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `roles_slug_idx` ON `roles` (`slug`,`org_id`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`template_id` text NOT NULL,
	`site_id` text NOT NULL,
	`assignee_id` text,
	`rrule` text NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`start_at` integer NOT NULL,
	`next_run_at` integer NOT NULL,
	`last_last_run_at` integer,
	`last_inspection_id` text,
	`auto_close` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `schedules_org_idx` ON `schedules` (`org_id`);--> statement-breakpoint
CREATE INDEX `schedules_next_idx` ON `schedules` (`active`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`refresh_hash` text NOT NULL,
	`user_agent` text,
	`ip` text,
	`org_id` text,
	`mfa_verified` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_hash_idx` ON `sessions` (`refresh_hash`);--> statement-breakpoint
CREATE TABLE `sites` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`address` text,
	`region` text,
	`contact_name` text,
	`notes` text,
	`kind` text DEFAULT 'site' NOT NULL,
	`parent_id` text,
	`criticality` text,
	`org_id` text,
	`qr_token` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sites_code_idx` ON `sites` (`code`,`org_id`);--> statement-breakpoint
CREATE INDEX `sites_parent_idx` ON `sites` (`parent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sites_qr_token_idx` ON `sites` (`qr_token`);--> statement-breakpoint
CREATE INDEX `sites_name_idx` ON `sites` (`name`);--> statement-breakpoint
CREATE TABLE `sso_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider` text DEFAULT 'oidc' NOT NULL,
	`issuer` text NOT NULL,
	`client_id` text NOT NULL,
	`client_secret` text NOT NULL,
	`scopes` text DEFAULT 'openid email profile' NOT NULL,
	`authorization_endpoint` text,
	`token_endpoint` text,
	`userinfo_endpoint` text,
	`jwks_uri` text,
	`email_domain` text,
	`jit_provision` integer DEFAULT true NOT NULL,
	`auto_assign_by_domain` integer DEFAULT false NOT NULL,
	`default_role` text DEFAULT 'inspector' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sso_org_idx` ON `sso_connections` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sso_issuer_org_idx` ON `sso_connections` (`org_id`,`issuer`);--> statement-breakpoint
CREATE TABLE `template_items` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`prompt` text NOT NULL,
	`guidance` text,
	`type` text DEFAULT 'yesno' NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`allow_na` integer DEFAULT true NOT NULL,
	`weight` integer DEFAULT 1 NOT NULL,
	`critical` integer DEFAULT false NOT NULL,
	`min_pass` integer,
	`max_value` real,
	`options` text,
	`pass_options` text,
	`order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `template_sections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `template_items_section_idx` ON `template_items` (`section_id`);--> statement-breakpoint
CREATE TABLE `template_sections` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `template_sections_template_idx` ON `template_sections` (`template_id`);--> statement-breakpoint
CREATE TABLE `templates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`category` text,
	`version` integer DEFAULT 1 NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`critical_count` integer DEFAULT 0 NOT NULL,
	`times_used` integer DEFAULT 0 NOT NULL,
	`org_id` text,
	`qr_token` text,
	`user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `templates_name_idx` ON `templates` (`name`);--> statement-breakpoint
CREATE INDEX `templates_archived_idx` ON `templates` (`is_archived`);--> statement-breakpoint
CREATE INDEX `templates_org_idx` ON `templates` (`org_id`);--> statement-breakpoint
CREATE TABLE `uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `uploads_user_idx` ON `uploads` (`user_id`);--> statement-breakpoint
CREATE INDEX `uploads_org_idx` ON `uploads` (`org_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'inspector' NOT NULL,
	`job_title` text,
	`phone` text,
	`avatar_hue` integer DEFAULT 210 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`prefs` text,
	`is_platform_admin` integer DEFAULT false NOT NULL,
	`external_id` text,
	`failed_logins` integer DEFAULT 0 NOT NULL,
	`locked_until` integer,
	`last_login_ip` text,
	`last_login_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_idx` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `users_role_idx` ON `users` (`role`);--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`webhook_id` text NOT NULL,
	`event` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`response_status` integer,
	`response_body` text,
	`next_attempt_at` integer,
	`created_at` integer NOT NULL,
	`delivered_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `deliveries_status_idx` ON `webhook_deliveries` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `deliveries_webhook_idx` ON `webhook_deliveries` (`webhook_id`);--> statement-breakpoint
CREATE INDEX `deliveries_org_idx` ON `webhook_deliveries` (`org_id`);--> statement-breakpoint
CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`events` text NOT NULL,
	`description` text,
	`enabled` integer DEFAULT true NOT NULL,
	`backoff_seconds` text,
	`user_id` text,
	`created_at` integer NOT NULL,
	`last_delivery_at` integer,
	`last_status` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `webhooks_org_idx` ON `webhooks` (`org_id`);

--> statement-breakpoint
/* ------------------------------------------------------------------ *
 * Enterprise backfill: existing single-tenant data is adopted by the
 * default instance. org_id columns are nullable at creation because
 * SQLite cannot add a NOT NULL column to a populated table without a
 * table rebuild; the UPDATEs below close the gap for every legacy row.
 * ------------------------------------------------------------------ */
INSERT OR IGNORE INTO organizations (id, name, slug, plan, status, isolation_mode, data_region,
  default_locale, default_timezone, branding, limits, features, settings, created_at, updated_at)
VALUES ('org_default', 'OpenSafety Demo', 'default', 'business', 'active', 'shared', 'eu-central-1',
  'en', 'Europe/Warsaw', '{"logoUploadId":null,"primaryColor":"#38bdf8","accentColor":"#34d399","emailSenderName":null,"supportUrl":null}',
  '{"seats":200,"sites":250,"inspectionsPerMonth":100000,"storageMb":200000,"webhooks":10,"apiCallsPerDay":500000}',
  '{"sso":true,"scim":false,"mfaRequired":false,"approvals":true,"whiteLabel":false,"dataResidency":false,"apiAccess":true,"webhooks":true}',
  '{"escalationDays":7,"requireVerification":true,"autoCloseDays":0,"retentionDays":0,"purgeAttachments":true,"scheduleTimezone":"UTC"}',
  0, 0);
--> statement-breakpoint
UPDATE sites SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE templates SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE inspections SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE issues SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE comments SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE uploads SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE audit_log SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
UPDATE sessions SET org_id = 'org_default' WHERE org_id IS NULL;
--> statement-breakpoint
/* Default roles, shared by every instance and used as the base for custom roles. */
INSERT OR IGNORE INTO roles (id, org_id, name, slug, description, permissions, is_system, created_at)
VALUES
 ('role_admin', NULL, 'Administrator', 'admin', 'Full control of the instance', '["*"]', 1, 0),
 ('role_manager', NULL, 'Manager', 'manager', 'Runs the safety programme', '["org:read","member:read","site:read","site:manage","template:read","template:manage","inspection:read","inspection:create","inspection:run","inspection:manage","inspection:export","schedule:manage","issue:read","issue:create","issue:manage","issue:verify","audit:read","audit:export","report:read","report:export","apikey:read"]', 1, 0),
 ('role_inspector', NULL, 'Inspector', 'inspector', 'Field inspections and actions', '["org:read","member:read","site:read","template:read","inspection:read","inspection:create","inspection:run","inspection:export","issue:read","issue:create","report:read"]', 1, 0),
 ('role_viewer', NULL, 'Viewer', 'viewer', 'Read-only access', '["org:read","member:read","site:read","template:read","inspection:read","issue:read","report:read"]', 1, 0);
--> statement-breakpoint
/* Every existing user becomes a member of the default instance, keeping
   their legacy role as the instance role. */
INSERT OR IGNORE INTO memberships (id, org_id, user_id, role, role_id, status, created_at)
SELECT 'mem_' || u.id, 'org_default', u.id,
  CASE u.role WHEN 'admin' THEN 'admin' WHEN 'manager' THEN 'manager' WHEN 'inspector' THEN 'inspector' ELSE 'viewer' END,
  NULL, 'active', u.created_at
FROM users u;
