-- Migration: 018_create_web_push_subscriptions.sql
-- Purpose: Store VAPID browser Web Push subscriptions and per-subscription push delivery outcomes.
-- Guarantees:
--   - Separate from native Android FCM (`user_devices`), leaving native FCM behavior 100% untouched.
--   - SHA-256 `endpoint_hash` guarantees InnoDB unique indexing across long push service endpoints.
--   - `notification_web_push_deliveries` mirrors `notification_device_deliveries` so a single
--     `notification_jobs` (`PUSH_DELIVERY`) record drives both FCM and Web Push without duplicate jobs.

CREATE TABLE IF NOT EXISTS `web_push_subscriptions` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `endpoint` VARCHAR(1024) NOT NULL,
  `endpoint_hash` CHAR(64) NOT NULL,
  `p256dh` VARCHAR(255) NOT NULL,
  `auth` VARCHAR(255) NOT NULL,
  `content_encoding` VARCHAR(32) NOT NULL DEFAULT 'aes128gcm',
  `user_agent` VARCHAR(255) NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `failure_count` INT NOT NULL DEFAULT 0,
  `last_error` VARCHAR(500) NULL,
  `last_used_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_web_push_endpoint_hash` (`endpoint_hash`),
  INDEX `idx_web_push_user_active` (`user_id`, `is_active`),
  CONSTRAINT `fk_web_push_subs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_web_push_deliveries` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `job_id` BIGINT NOT NULL,
  `subscription_id` BIGINT NOT NULL,
  `status` ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
  `attempts` INT NOT NULL DEFAULT 0,
  `last_error` VARCHAR(1000) NULL,
  `sent_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_job_web_sub` (`job_id`, `subscription_id`),
  INDEX `idx_web_deliv_job` (`job_id`, `status`),
  CONSTRAINT `fk_web_deliv_job` FOREIGN KEY (`job_id`) REFERENCES `notification_jobs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_web_deliv_sub` FOREIGN KEY (`subscription_id`) REFERENCES `web_push_subscriptions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rollback instructions (manual / emergency only; do not execute automatically):
--   DROP TABLE IF EXISTS `notification_web_push_deliveries`;
--   DROP TABLE IF EXISTS `web_push_subscriptions`;
