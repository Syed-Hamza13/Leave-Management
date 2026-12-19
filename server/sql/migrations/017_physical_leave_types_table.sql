/*
 * Promotes Leave Balance & Types from a generic JSON managed table into a real
 * physical MySQL table (`leave_types`) while keeping dynamic form mappings,
 * extra custom columns (`custom_values`), and section configuration intact.
 */

ALTER TABLE table_definitions
  MODIFY COLUMN storage_kind ENUM('managed', 'system_users', 'system_leave_types')
  NOT NULL DEFAULT 'managed';

CREATE TABLE IF NOT EXISTS leave_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  leave_type VARCHAR(160) NOT NULL,
  active_name VARCHAR(160) GENERATED ALWAYS AS (IF(status = 'active', leave_type, NULL)) VIRTUAL,
  balance DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  carry_forward TINYINT(1) NOT NULL DEFAULT 0,
  leave_unit VARCHAR(40) NOT NULL DEFAULT 'days',
  entitlement_period VARCHAR(64) NULL DEFAULT '1_year',
  accrual_frequency VARCHAR(40) NULL DEFAULT 'yearly',
  accrual_start_month VARCHAR(32) NULL DEFAULT 'January',
  accrual_end_month VARCHAR(32) NULL DEFAULT 'December',
  accrual_amount DECIMAL(10, 2) NULL DEFAULT 0.00,
  final_accrual_month VARCHAR(32) NULL,
  final_accrual_amount DECIMAL(10, 2) NULL,
  custom_values JSON NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  archived_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_leave_types_active_name (active_name),
  KEY idx_leave_types_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Migrate existing Leave Balance & Types rows (preserving exact IDs 105..109)
INSERT IGNORE INTO leave_types (
  id,
  leave_type,
  balance,
  carry_forward,
  leave_unit,
  entitlement_period,
  accrual_frequency,
  accrual_start_month,
  accrual_end_month,
  accrual_amount,
  final_accrual_month,
  final_accrual_amount,
  custom_values,
  status,
  created_by,
  updated_by,
  created_at,
  updated_at,
  archived_at
)
SELECT
  r.id,
  COALESCE(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_type')), 'null'), ''),
    CONCAT('Leave Type #', r.id)
  ) AS leave_type,
  COALESCE(
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.balance')), 'null'), '') AS DECIMAL(10, 2)),
    0.00
  ) AS balance,
  CASE
    WHEN JSON_EXTRACT(r.data, '$.carry_forward') = true
      OR LOWER(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.carry_forward'))) IN ('true', '1', 'yes')
    THEN 1
    ELSE 0
  END AS carry_forward,
  COALESCE(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_unit')), 'null'), ''),
    'days'
  ) AS leave_unit,
  NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.entitlement_period')), 'null'), '') AS entitlement_period,
  COALESCE(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.accrual_frequency')), 'null'), ''),
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.accrual_freqency')), 'null'), ''),
    'yearly'
  ) AS accrual_frequency,
  NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.accrual_start_month')), 'null'), '') AS accrual_start_month,
  COALESCE(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.accrual_end_month')), 'null'), ''),
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.acccrual_end_month')), 'null'), '')
  ) AS accrual_end_month,
  CAST(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.accrual_amount')), 'null'), '')
    AS DECIMAL(10, 2)
  ) AS accrual_amount,
  NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.final_accrual_month')), 'null'), '') AS final_accrual_month,
  CAST(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.final_accrual_amount')), 'null'), '')
    AS DECIMAL(10, 2)
  ) AS final_accrual_amount,
  JSON_OBJECT() AS custom_values,
  r.status,
  r.created_by,
  r.updated_by,
  r.created_at,
  r.updated_at,
  r.archived_at
FROM table_records r
WHERE r.table_id = 103;

-- Remove migrated JSON rows from table_records so Leave Types live cleanly in `leave_types`
DELETE FROM table_records WHERE table_id = 103;

-- Convert table_definitions id=103 to system_leave_types backing physical table `leave_types`
UPDATE table_definitions
SET storage_kind = 'system_leave_types',
    physical_table = 'leave_types',
    is_system = 1,
    display_column_key = COALESCE(display_column_key, 'leave_type')
WHERE id = 103;

-- Lock core 11 columns and map each to its exact physical SQL column
UPDATE column_definitions
SET is_system = 1, is_required = 1, physical_column = 'leave_type'
WHERE table_id = 103 AND column_key = 'leave_type' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'balance'
WHERE table_id = 103 AND column_key = 'balance' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'carry_forward'
WHERE table_id = 103 AND column_key = 'carry_forward' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'leave_unit'
WHERE table_id = 103 AND column_key = 'leave_unit' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'entitlement_period'
WHERE table_id = 103 AND column_key = 'entitlement_period' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'accrual_frequency'
WHERE table_id = 103 AND column_key IN ('accrual_frequency', 'accrual_freqency') AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'accrual_start_month'
WHERE table_id = 103 AND column_key = 'accrual_start_month' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'accrual_end_month'
WHERE table_id = 103 AND column_key IN ('accrual_end_month', 'acccrual_end_month') AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'accrual_amount'
WHERE table_id = 103 AND column_key = 'accrual_amount' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'final_accrual_month'
WHERE table_id = 103 AND column_key = 'final_accrual_month' AND status = 'active';

UPDATE column_definitions
SET is_system = 1, physical_column = 'final_accrual_amount'
WHERE table_id = 103 AND column_key = 'final_accrual_amount' AND status = 'active';

-- Reconcile any existing user_leave_balances links and enforce Foreign Key integrity
UPDATE user_leave_balances ulb
LEFT JOIN leave_types lt ON LOWER(lt.leave_type) = LOWER(ulb.leave_type)
SET ulb.leave_type_record_id = lt.id
WHERE ulb.leave_type_record_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM leave_types lt2 WHERE lt2.id = ulb.leave_type_record_id);

ALTER TABLE user_leave_balances
  ADD CONSTRAINT fk_ulb_leave_type
    FOREIGN KEY (leave_type_record_id)
    REFERENCES leave_types(id)
    ON DELETE SET NULL
    ON UPDATE CASCADE;
