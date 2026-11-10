-- Anonymous counters only. No event log, visitor identity or URL is stored.
CREATE TABLE IF NOT EXISTS traffic_control (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
 rows_used INTEGER NOT NULL DEFAULT 0,
 started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT OR IGNORE INTO traffic_control (id) VALUES (1);
CREATE TABLE IF NOT EXISTS traffic_daily (
 day TEXT NOT NULL,
 kind TEXT NOT NULL CHECK (kind IN ('view', 'click')),
 platform TEXT NOT NULL,
 item TEXT NOT NULL,
 source TEXT NOT NULL CHECK (source IN ('direct', 'internal', 'search', 'social', 'other')),
 device TEXT NOT NULL CHECK (device IN ('mobile', 'tablet', 'desktop')),
 total INTEGER NOT NULL CHECK (total > 0),
 PRIMARY KEY (day, kind, platform, item, source, device)
) WITHOUT ROWID;
-- Atomic bound even when the daily job is unavailable. Existing counters can
-- still increase. Failures are surfaced as unavailable, never invented zeros.
CREATE TRIGGER IF NOT EXISTS traffic_capacity BEFORE INSERT ON traffic_daily
 WHEN NOT EXISTS (SELECT 1 FROM traffic_daily WHERE day = NEW.day AND kind = NEW.kind
 AND platform = NEW.platform AND item = NEW.item AND source = NEW.source AND device = NEW.device)
 BEGIN
 SELECT CASE WHEN (SELECT rows_used FROM traffic_control WHERE id = 1) >= 1000000
 THEN RAISE(ABORT, 'TRAFFIC_CAPACITY') END;
 END;
CREATE TRIGGER IF NOT EXISTS traffic_added AFTER INSERT ON traffic_daily BEGIN
 UPDATE traffic_control SET rows_used = rows_used + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS traffic_removed AFTER DELETE ON traffic_daily BEGIN
 UPDATE traffic_control SET rows_used = rows_used - 1 WHERE id = 1;
END;
