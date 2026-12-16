-- Migration 020: Half-Day Leave Request Support
-- Safe, backward-compatible migration extending leave_requests without breaking existing full-day records.

SET FOREIGN_KEY_CHECKS = 0;

-- 1. Add leave_duration column to leave_requests (defaults existing rows to FULL_DAY)
SET @has_leave_duration := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'leave_requests' AND column_name = 'leave_duration'
);
SET @sql_add_leave_duration := IF(@has_leave_duration = 0,
  'ALTER TABLE `leave_requests` ADD COLUMN `leave_duration` ENUM(''FULL_DAY'', ''HALF_DAY'') NOT NULL DEFAULT ''FULL_DAY'' AFTER `leave_type`',
  'SELECT 1'
);
PREPARE stmt_add_leave_duration FROM @sql_add_leave_duration;
EXECUTE stmt_add_leave_duration;
DEALLOCATE PREPARE stmt_add_leave_duration;

-- 2. Add half_day_period column to leave_requests (NULL for FULL_DAY rows)
SET @has_half_day_period := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'leave_requests' AND column_name = 'half_day_period'
);
SET @sql_add_half_day_period := IF(@has_half_day_period = 0,
  'ALTER TABLE `leave_requests` ADD COLUMN `half_day_period` ENUM(''FIRST_HALF'', ''SECOND_HALF'') NULL DEFAULT NULL AFTER `leave_duration`',
  'SELECT 1'
);
PREPARE stmt_add_half_day_period FROM @sql_add_half_day_period;
EXECUTE stmt_add_half_day_period;
DEALLOCATE PREPARE stmt_add_half_day_period;

-- 3. Add supporting index for staff + date + period overlap checks and attendance leave merges
SET @has_leave_period_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'leave_requests' AND index_name = 'idx_leave_staff_period'
);
SET @sql_add_leave_period_idx := IF(@has_leave_period_idx = 0,
  'CREATE INDEX `idx_leave_staff_period` ON `leave_requests` (`staff_id`, `status`, `start_date`, `end_date`, `half_day_period`)',
  'SELECT 1'
);
PREPARE stmt_add_leave_period_idx FROM @sql_add_leave_period_idx;
EXECUTE stmt_add_leave_period_idx;
DEALLOCATE PREPARE stmt_add_leave_period_idx;

SET FOREIGN_KEY_CHECKS = 1;
