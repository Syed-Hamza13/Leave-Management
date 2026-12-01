/*
 * In-app notifications for leave requests, approvals, and Informed / CC targets.
 */

CREATE TABLE IF NOT EXISTS notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

    user_id BIGINT UNSIGNED NOT NULL,

    title VARCHAR(255) NOT NULL,

    message TEXT NOT NULL,

    category VARCHAR(64) NOT NULL DEFAULT 'leave_cc',

    event_type VARCHAR(64) NOT NULL DEFAULT 'on_request',

    entity_type VARCHAR(64) NULL,

    entity_id BIGINT UNSIGNED NULL,

    link_url VARCHAR(255) NULL,

    metadata JSON NULL,

    is_read TINYINT(1) NOT NULL DEFAULT 0,

    read_at DATETIME NULL,

    created_by BIGINT UNSIGNED NULL,

    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    KEY idx_notifications_user_read (user_id, is_read, id),

    KEY idx_notifications_entity (entity_type, entity_id),

    CONSTRAINT fk_notifications_user
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
)
ENGINE=InnoDB
DEFAULT CHARSET=utf8mb4
COLLATE=utf8mb4_unicode_ci;
