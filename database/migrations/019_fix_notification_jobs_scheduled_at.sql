-- Migration 019: Remove implicit ON UPDATE CURRENT_TIMESTAMP() from notification_jobs.scheduled_at
-- Safe, idempotent migration preserving all existing rows, scheduled_at values, indexes, and foreign keys.

SET @has_on_update_sched := (
  SELECT COUNT(*)
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'notification_jobs'
    AND column_name = 'scheduled_at'
    AND LOWER(EXTRA) LIKE '%on update%'
);

SET @sql_fix_scheduled_at := IF(@has_on_update_sched > 0,
  'ALTER TABLE `notification_jobs` MODIFY COLUMN `scheduled_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP',
  'SELECT 1'
);

PREPARE stmt_fix_scheduled_at FROM @sql_fix_scheduled_at;
EXECUTE stmt_fix_scheduled_at;
DEALLOCATE PREPARE stmt_fix_scheduled_at;
