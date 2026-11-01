-- V2-76: apply separately; the data Worker's tables and cron stay unchanged.
CREATE TABLE IF NOT EXISTS health_state (
 monitor TEXT PRIMARY KEY,
 signature TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(signature)),
 details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
 checked_at TEXT,
 notified_signature TEXT CHECK (notified_signature IS NULL OR json_valid(notified_signature)),
 notified_at TEXT,
 notification_error TEXT CHECK (notification_error IS NULL OR notification_error = 'HEALTH_TELEGRAM_FAILED'),
 lease_token TEXT,
 lease_until INTEGER NOT NULL DEFAULT 0
);
