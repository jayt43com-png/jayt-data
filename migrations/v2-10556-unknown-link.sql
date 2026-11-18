-- Private intake only: this table is never a snapshot/catalog source.
CREATE TABLE IF NOT EXISTS unknown_link_budget (
 day TEXT PRIMARY KEY, rows_read INTEGER NOT NULL, reserved_rows INTEGER NOT NULL DEFAULT 0,
 expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS unknown_link_rate (
 ip_key TEXT PRIMARY KEY, instants TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS unknown_link_rate_expiry ON unknown_link_rate(expires_at);
CREATE TABLE IF NOT EXISTS unknown_link_metrics (
 day TEXT PRIMARY KEY, total_links INTEGER NOT NULL DEFAULT 0,
 unknown_links INTEGER NOT NULL DEFAULT 0, voucher_hits INTEGER NOT NULL DEFAULT 0,
 catalog_growth_daily INTEGER NOT NULL DEFAULT 0 CHECK(catalog_growth_daily <= 500)
);
CREATE VIEW IF NOT EXISTS unknown_link_rates AS SELECT *,
 1.0 * unknown_links / NULLIF(total_links, 0) AS unknown_link_rate,
 1.0 * voucher_hits / NULLIF(unknown_links, 0) AS unknown_voucher_hit_rate
 FROM unknown_link_metrics;
CREATE TABLE IF NOT EXISTS unknown_link_queue (
 platform TEXT NOT NULL, item_id TEXT NOT NULL, shop_id TEXT, product_url TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status = 'QUEUED_FOR_PRICE_TRACKING'),
 source TEXT NOT NULL, observed_at TEXT NOT NULL, last_queued_at INTEGER NOT NULL,
 last_checked_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(platform, item_id)
);
CREATE INDEX IF NOT EXISTS unknown_link_queue_priority ON unknown_link_queue(last_checked_at, last_queued_at);
CREATE TRIGGER IF NOT EXISTS unknown_link_growth AFTER INSERT ON unknown_link_queue BEGIN
 INSERT INTO unknown_link_metrics(day, catalog_growth_daily) VALUES(substr(NEW.observed_at, 1, 10), 1)
 ON CONFLICT(day) DO UPDATE SET catalog_growth_daily = catalog_growth_daily + 1;
END;
