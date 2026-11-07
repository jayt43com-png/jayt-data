-- V2-241: additive only. Apply explicitly after approval; no backfill or sends.
CREATE TABLE IF NOT EXISTS daily_picks (
 day TEXT PRIMARY KEY NOT NULL CHECK (date(day) IS NOT NULL AND date(day) = day),
 payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
 markdown TEXT NOT NULL,
 created_at TEXT NOT NULL CHECK (julianday(created_at) IS NOT NULL),
 valid_until TEXT NOT NULL CHECK (julianday(valid_until) > julianday(created_at))
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS notification_outbox (
 id TEXT PRIMARY KEY NOT NULL,
 type TEXT NOT NULL CHECK (type IN ('daily_picks', 'saved_reminder')),
 content_json TEXT NOT NULL CHECK (json_valid(content_json) AND json_type(content_json) = 'object'),
 channel TEXT NOT NULL CHECK (channel IN ('telegram', 'zalo', 'webpush')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
 day TEXT NOT NULL CHECK (date(day) IS NOT NULL AND date(day) = day),
 recipient_day_key TEXT CHECK (recipient_day_key IS NULL OR (length(recipient_day_key) = 64 AND recipient_day_key NOT GLOB '*[^a-f0-9]*')),
 created_at TEXT NOT NULL CHECK (julianday(created_at) IS NOT NULL),
 expires_at TEXT NOT NULL CHECK (julianday(expires_at) > julianday(created_at)),
 sent_at TEXT CHECK (sent_at IS NULL OR julianday(sent_at) >= julianday(created_at)),
 CHECK ((type = 'saved_reminder' AND recipient_day_key IS NOT NULL) OR (type = 'daily_picks' AND recipient_day_key IS NULL)),
 CHECK ((status = 'sent' AND sent_at IS NOT NULL) OR (status != 'sent' AND sent_at IS NULL))
) WITHOUT ROWID;

-- Includes pending/sent/failed and every channel: retries cannot consume a
-- second daily slot. Keep these keys until the Vietnamese day has ended.
CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_customer_day ON notification_outbox (day, recipient_day_key)
 WHERE type = 'saved_reminder';
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON notification_outbox (status, channel, expires_at, created_at);
