/*
 * Distinguishes routine/annual leave types ('regular') from event/case-based
 * special leave types ('special', e.g. Maternity & Paternity) on the unified
 * `leave_types` table without splitting Foreign Keys or dynamic form mappings.
 */

ALTER TABLE leave_types
  ADD COLUMN leave_category ENUM('regular', 'special') NOT NULL DEFAULT 'regular' AFTER leave_type;

UPDATE leave_types
SET leave_category = 'special',
    accrual_start_month = NULL,
    accrual_end_month = NULL,
    accrual_amount = NULL
WHERE LOWER(leave_type) IN ('maternity leave', 'paternity leave');
