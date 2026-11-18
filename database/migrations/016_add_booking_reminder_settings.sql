-- Migration 016: Add reminder_settings column to bookings table
-- Safe, repeatable migration for booking reminder customization

SET @has_remind_settings := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'bookings' AND column_name = 'reminder_settings'
);
SET @sql_add_remind_settings := IF(@has_remind_settings = 0,
  'ALTER TABLE `bookings` ADD COLUMN `reminder_settings` VARCHAR(255) NULL AFTER `schedule_version`',
  'SELECT 1'
);
PREPARE stmt_add_remind_settings FROM @sql_add_remind_settings;
EXECUTE stmt_add_remind_settings;
DEALLOCATE PREPARE stmt_add_remind_settings;
