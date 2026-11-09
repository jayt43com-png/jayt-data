-- Anonymous, idempotent vote events. Rollback writes with COUPON_VOTES_DISABLED=1.
CREATE TABLE IF NOT EXISTS coupon_votes (
 id TEXT PRIMARY KEY,
 coupon_id TEXT NOT NULL,
 platform TEXT NOT NULL CHECK (platform IN ('shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones')),
 type TEXT NOT NULL CHECK (type IN ('report_dead', 'used_success')),
 created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS coupon_votes_window ON coupon_votes(created_at, platform, coupon_id);
