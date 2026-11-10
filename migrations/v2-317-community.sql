-- Product identity only; no visitor identity or request metadata.
CREATE TABLE IF NOT EXISTS community_events (
 coupon_id TEXT NOT NULL,
 type TEXT NOT NULL CHECK (type IN ('copy_code', 'go')),
 observed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS community_window ON community_events(observed_at, coupon_id, type);
CREATE TRIGGER IF NOT EXISTS community_capacity BEFORE INSERT ON community_events
 WHEN (SELECT COUNT(*) FROM community_events) >= 100000
 BEGIN SELECT RAISE(ABORT, 'COMMUNITY_CAPACITY'); END;
