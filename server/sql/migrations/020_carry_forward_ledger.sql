/*
 * Tracks Year-End Leave Carry Forward executions (`leave_carry_forward_runs`)
 * and per-employee, per-leave-type carry-forward vs dissolved/lapsed amounts
 * (`leave_carry_forward_entries`) so year transitions are auditable and idempotent.
 */

CREATE TABLE IF NOT EXISTS leave_carry_forward_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  from_year INT NOT NULL,
  to_year INT NOT NULL,
  execution_mode ENUM('notify_admin_approval', 'automatic') NOT NULL DEFAULT 'notify_admin_approval',
  status ENUM('completed', 'failed') NOT NULL DEFAULT 'completed',
  total_employees INT NOT NULL DEFAULT 0,
  total_entries INT NOT NULL DEFAULT 0,
  total_carried_forward DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  total_dissolved DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  notes VARCHAR(500) NULL,
  executed_by BIGINT UNSIGNED NULL,
  executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cf_run_years (from_year, to_year),
  KEY idx_cf_run_to_year (to_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leave_carry_forward_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_id BIGINT UNSIGNED NOT NULL,
  from_year INT NOT NULL,
  to_year INT NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  leave_type_record_id BIGINT UNSIGNED NULL,
  leave_type VARCHAR(160) NOT NULL,
  leave_unit VARCHAR(40) NOT NULL DEFAULT 'days',
  previous_remaining DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  carried_forward DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  dissolved_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  new_allocated_quota DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  new_closing_balance DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  max_carry_forward_limit DECIMAL(10, 2) NULL,
  max_accumulation_cap DECIMAL(10, 2) NULL,
  was_overridden TINYINT(1) NOT NULL DEFAULT 0,
  notes VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cf_entry (from_year, to_year, user_id, leave_type),
  KEY idx_cf_entry_run (run_id),
  KEY idx_cf_entry_user_year (user_id, to_year),
  CONSTRAINT fk_cf_entry_run
    FOREIGN KEY (run_id) REFERENCES leave_carry_forward_runs(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_cf_entry_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_cf_entry_leave_type
    FOREIGN KEY (leave_type_record_id) REFERENCES leave_types(id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
