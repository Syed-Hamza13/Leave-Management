/*
 * Adds Paid vs Unpaid (LWP) classification to `leave_types` (including the
 * `Leave Without Pay` leave type and dynamic form/table column mapping on
 * Leave Balance & Types), tracks cumulative `lwp_taken` on `user_leave_balances`,
 * and introduces a dedicated `leave_lwp_records` ledger table so every LWP
 * occurrence ("when LWP was applied") is permanently recorded and queryable.
 */

ALTER TABLE leave_types
  ADD COLUMN pay_type ENUM('paid', 'unpaid') NOT NULL DEFAULT 'paid' AFTER leave_category;

ALTER TABLE user_leave_balances
  ADD COLUMN lwp_taken DECIMAL(10, 2) NOT NULL DEFAULT 0.00 AFTER availed;

CREATE TABLE IF NOT EXISTS leave_lwp_records (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  leave_request_id BIGINT UNSIGNED NOT NULL,
  leave_type_record_id BIGINT UNSIGNED NULL,
  leave_type VARCHAR(160) NOT NULL,
  year INT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  leave_unit VARCHAR(40) NOT NULL DEFAULT 'days',
  lwp_days DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  lwp_units DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  lwp_source ENUM('direct_lwp', 'monthly_limit_overflow', 'balance_exhausted') NOT NULL DEFAULT 'balance_exhausted',
  reason VARCHAR(1000) NULL,
  notes VARCHAR(500) NULL,
  approved_by BIGINT UNSIGNED NULL,
  approved_at DATETIME NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_lwp_request (leave_request_id),
  KEY idx_lwp_user_year (user_id, year),
  KEY idx_lwp_user_dates (user_id, start_date, end_date),
  KEY idx_lwp_type_year (leave_type, year),
  CONSTRAINT fk_lwp_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_lwp_leave_type
    FOREIGN KEY (leave_type_record_id) REFERENCES leave_types(id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed Leave Without Pay (Unpaid) as a real catalog entry if not already present
INSERT INTO leave_types (
  leave_type,
  leave_category,
  pay_type,
  balance,
  carry_forward,
  leave_unit,
  entitlement_period,
  accrual_frequency,
  accrual_start_month,
  accrual_end_month,
  accrual_amount,
  custom_values,
  status
)
SELECT
  'Leave Without Pay',
  'regular',
  'unpaid',
  -1.00,
  0,
  'days',
  '1_year',
  'yearly',
  'January',
  'December',
  0.00,
  JSON_OBJECT(),
  'active'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM leave_types WHERE LOWER(leave_type) = 'leave without pay' AND status = 'active'
);

-- Register Pay Type dropdown + field + column on Leave Balance & Types (form 52 / table 103 / mapping 52)
INSERT IGNORE INTO dropdown_definitions (dropdown_key, label, description, status)
VALUES (
  'leave_pay_type',
  'Leave Pay Type',
  'Distinguishes Paid leave types from Unpaid (Leave Without Pay / LWP) leave types',
  'active'
);

SET @pay_dd_id := (SELECT id FROM dropdown_definitions WHERE dropdown_key = 'leave_pay_type' LIMIT 1);

INSERT INTO dropdown_options (dropdown_id, option_value, label, sort_order, is_active)
SELECT @pay_dd_id, 'paid', 'Paid Leave', 10, 1
FROM DUAL
WHERE @pay_dd_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM dropdown_options WHERE dropdown_id = @pay_dd_id AND option_value = 'paid'
  );

INSERT INTO dropdown_options (dropdown_id, option_value, label, sort_order, is_active)
SELECT @pay_dd_id, 'unpaid', 'Unpaid (LWP)', 20, 1
FROM DUAL
WHERE @pay_dd_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM dropdown_options WHERE dropdown_id = @pay_dd_id AND option_value = 'unpaid'
  );

INSERT IGNORE INTO field_definitions (
  field_key, label, description, data_type, config, is_required, default_value, help_text, status
)
VALUES (
  'pay_type',
  'Pay Type',
  'Whether this leave type deducts from paid quota or counts as Leave Without Pay (LWP)',
  'dropdown',
  JSON_OBJECT('dropdownId', @pay_dd_id),
  1,
  JSON_QUOTE('paid'),
  'Select Unpaid (LWP) for salary-deductible Leave Without Pay types.',
  'active'
);

SET @pay_field_id := (SELECT id FROM field_definitions WHERE field_key = 'pay_type' LIMIT 1);

INSERT INTO form_fields (form_id, field_id, sort_order, label_override)
SELECT 52, @pay_field_id, 15, 'Pay Type'
FROM DUAL
WHERE @pay_field_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM form_definitions WHERE id = 52)
  AND NOT EXISTS (SELECT 1 FROM form_fields WHERE form_id = 52 AND field_id = @pay_field_id);

INSERT INTO column_definitions (
  table_id, column_key, label, description, data_type, config,
  is_system, is_required, is_searchable, is_filterable, is_visible,
  sort_order, physical_column, status
)
SELECT
  103,
  'pay_type',
  'Pay Type',
  'Paid Leave vs Unpaid (LWP)',
  'dropdown',
  JSON_OBJECT('dropdownId', @pay_dd_id),
  1,
  1,
  1,
  1,
  1,
  15,
  'pay_type',
  'active'
FROM DUAL
WHERE @pay_dd_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM table_definitions WHERE id = 103)
  AND NOT EXISTS (
    SELECT 1 FROM column_definitions WHERE table_id = 103 AND column_key = 'pay_type' AND status = 'active'
  );

SET @pay_ff_id := (SELECT id FROM form_fields WHERE form_id = 52 AND field_id = @pay_field_id LIMIT 1);
SET @pay_col_id := (SELECT id FROM column_definitions WHERE table_id = 103 AND column_key = 'pay_type' AND status = 'active' LIMIT 1);

INSERT INTO field_column_mappings (mapping_id, form_field_id, column_id)
SELECT 52, @pay_ff_id, @pay_col_id
FROM DUAL
WHERE @pay_ff_id IS NOT NULL
  AND @pay_col_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM form_table_mappings WHERE id = 52)
  AND NOT EXISTS (
    SELECT 1 FROM field_column_mappings WHERE mapping_id = 52 AND column_id = @pay_col_id
  );

-- Backfill LWP ledger records from existing Approved leave requests
INSERT IGNORE INTO leave_lwp_records (
  user_id,
  leave_request_id,
  leave_type_record_id,
  leave_type,
  year,
  start_date,
  end_date,
  leave_unit,
  lwp_days,
  lwp_units,
  lwp_source,
  reason,
  notes,
  approved_by,
  approved_at,
  created_by
)
SELECT
  CAST(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) AS UNSIGNED) AS user_id,
  r.id AS leave_request_id,
  lt.id AS leave_type_record_id,
  COALESCE(lt.leave_type, JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_type'))) AS leave_type,
  YEAR(STR_TO_DATE(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date')), '%Y-%m-%d')) AS year,
  STR_TO_DATE(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date')), '%Y-%m-%d') AS start_date,
  STR_TO_DATE(
    COALESCE(
      NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.end_date')), 'null'), ''),
      JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date'))
    ),
    '%Y-%m-%d'
  ) AS end_date,
  COALESCE(
    NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_unit')), 'null'), ''),
    lt.leave_unit,
    'days'
  ) AS leave_unit,
  COALESCE(
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.lwp_days')), 'null'), '') AS DECIMAL(10, 2)),
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.days')), 'null'), '') AS DECIMAL(10, 2)),
    0.00
  ) AS lwp_days,
  COALESCE(
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.lwp_units')), 'null'), '') AS DECIMAL(10, 2)),
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.lwp_days')), 'null'), '') AS DECIMAL(10, 2)),
    CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.days')), 'null'), '') AS DECIMAL(10, 2)),
    0.00
  ) AS lwp_units,
  CASE
    WHEN COALESCE(lt.pay_type, 'paid') = 'unpaid'
      OR LOWER(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_type'))) = 'leave without pay'
      THEN 'direct_lwp'
    WHEN LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.balance_breakdown_message')), '')) LIKE 'monthly limit%'
      OR COALESCE(CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.paid_units')), 'null'), '') AS DECIMAL(10, 2)), 0) > 0
      THEN 'monthly_limit_overflow'
    ELSE 'balance_exhausted'
  END AS lwp_source,
  NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.reason')), 'null'), '') AS reason,
  LEFT(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.balance_breakdown_message')), 'null'), ''), 500) AS notes,
  CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.approved_by')), 'null'), '') AS UNSIGNED) AS approved_by,
  COALESCE(
    STR_TO_DATE(
      SUBSTRING(REPLACE(REPLACE(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.approved_at')), 'null'), ''), 'T', ' '), 'Z', ''), 1, 19),
      '%Y-%m-%d %H:%i:%s'
    ),
    r.updated_at
  ) AS approved_at,
  r.created_by
FROM table_records r
INNER JOIN table_definitions td
  ON td.id = r.table_id
  AND td.table_key = 'leave_requests'
  AND td.status = 'active'
LEFT JOIN leave_types lt
  ON LOWER(lt.leave_type) = LOWER(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_type')))
  AND lt.status = 'active'
WHERE r.status = 'active'
  AND JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.status')) = 'Approved'
  AND (
    COALESCE(CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.lwp_days')), 'null'), '') AS DECIMAL(10, 2)), 0) > 0
    OR COALESCE(CAST(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.lwp_units')), 'null'), '') AS DECIMAL(10, 2)), 0) > 0
    OR COALESCE(lt.pay_type, 'paid') = 'unpaid'
    OR LOWER(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.leave_type'))) = 'leave without pay'
  );

UPDATE user_leave_balances ulb
LEFT JOIN (
  SELECT user_id, LOWER(leave_type) AS lt_key, year, SUM(lwp_units) AS total_lwp
  FROM leave_lwp_records
  GROUP BY user_id, LOWER(leave_type), year
) lwp_agg
  ON lwp_agg.user_id = ulb.user_id
  AND lwp_agg.lt_key = LOWER(ulb.leave_type)
  AND lwp_agg.year = ulb.year
SET ulb.lwp_taken = COALESCE(lwp_agg.total_lwp, 0.00);
