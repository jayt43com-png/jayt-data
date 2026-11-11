-- Daily anonymous copy counters. Requires v2-292-traffic.sql first.
CREATE TABLE IF NOT EXISTS copy_daily (
 day TEXT NOT NULL,
 kind TEXT NOT NULL CHECK (kind IN ('copy_view', 'copy_tap', 'go')),
 copy_id TEXT NOT NULL,
 tone TEXT NOT NULL CHECK (tone IN ('neutral', 'friendly', 'concise')),
 context TEXT NOT NULL CHECK (context IN ('home', 'product', 'voucher', 'saved', 'shelf')),
 total INTEGER NOT NULL CHECK (total > 0),
 PRIMARY KEY (day, kind, copy_id, tone, context)
) WITHOUT ROWID;
-- Temporary abuse prevention only, never joined to counters or exported.
-- Expired entries are deleted by the next accepted request, even after restart.
CREATE TABLE IF NOT EXISTS copy_rate (
 session_hash TEXT PRIMARY KEY,
 expires_ms INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS copy_rate_expiry ON copy_rate (expires_ms);
