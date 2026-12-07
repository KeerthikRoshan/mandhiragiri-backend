-- Mandhiragiri Jothidam - Phase 11: Harden Refresh Token Rotation & Bounded Recovery
-- Adds token family lineage, replacement pointer, short-window rotation timestamp,
-- and explicitly removes implicit ON UPDATE CURRENT_TIMESTAMP from expires_at.
-- Reversible via DROP INDEX / DROP COLUMN.

ALTER TABLE `user_sessions`
  MODIFY COLUMN `expires_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN `family_id` VARCHAR(64) NULL AFTER `token_hash`,
  ADD COLUMN `replaced_by_session_id` BIGINT NULL AFTER `family_id`,
  ADD COLUMN `rotated_at` TIMESTAMP NULL DEFAULT NULL AFTER `expires_at`,
  ADD COLUMN `recovery_count` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `is_revoked`,
  ADD INDEX `idx_sessions_family_id` (`family_id`),
  ADD INDEX `idx_sessions_replaced_by` (`replaced_by_session_id`);
