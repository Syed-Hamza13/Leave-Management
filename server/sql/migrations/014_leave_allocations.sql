/*
 * Per-user leave balance ledger supporting dynamic leave type eligibility,
 * mid-year onboarding/proration, manual adjustments, and live deduction.
 */

CREATE TABLE IF NOT EXISTS user_leave_balances (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    user_id BIGINT UNSIGNED NOT NULL,

    leave_type_record_id BIGINT UNSIGNED NULL,

    leave_type VARCHAR(160) NOT NULL,

    year INT NOT NULL,

    leave_unit VARCHAR(40) NOT NULL DEFAULT 'days',

    allocated_quota DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    carry_forward DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    used_before_onboarding DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    availed DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    manual_adjustment DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    closing_balance DECIMAL(10, 2) NOT NULL DEFAULT 0.00,

    is_eligible TINYINT(1) NOT NULL DEFAULT 1,

    is_overridden TINYINT(1) NOT NULL DEFAULT 0,

    source_mode VARCHAR(32) NOT NULL DEFAULT 'full',

    effective_month VARCHAR(32) NULL,

    notes VARCHAR(500) NULL,

    created_by BIGINT UNSIGNED NULL,

    updated_by BIGINT UNSIGNED NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    UNIQUE KEY uq_user_leave_year (user_id, leave_type, year),

    KEY idx_ulb_user_year (user_id, year),

    KEY idx_ulb_type_year (leave_type, year),

    CONSTRAINT fk_ulb_user
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
)
ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_unicode_ci;
