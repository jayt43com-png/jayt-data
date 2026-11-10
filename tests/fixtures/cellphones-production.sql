-- ASSUMPTION: legacy contract derived from schema.sql, not a production snapshot.
-- Reproduces a possible 7500 cause; actual production schema still needs checking.
-- Only tables used by this writer; no catalog_items or price_observations.
CREATE TABLE IF NOT EXISTS deal_feed (
 domain TEXT NOT NULL,
 product_id TEXT NOT NULL,
 merchant TEXT,
 name TEXT NOT NULL,
 category TEXT,
 price_vnd INTEGER NOT NULL CHECK (price_vnd > 0),
 listing_price_vnd INTEGER NOT NULL CHECK (listing_price_vnd >= price_vnd),
 discount_rate INTEGER CHECK (discount_rate IS NULL OR discount_rate BETWEEN 0 AND 100),
 campaign TEXT,
 promotion TEXT,
 image TEXT,
 affiliate_url TEXT NOT NULL,
 source_updated_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 run_id TEXT NOT NULL,
 PRIMARY KEY (domain, product_id)
);

CREATE TABLE IF NOT EXISTS deal_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 domain TEXT NOT NULL,
 product_id TEXT NOT NULL,
 price_vnd INTEGER NOT NULL,
 discount_rate INTEGER,
 observed_at TEXT NOT NULL,
 run_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deal_feed_runs (
 run_id TEXT PRIMARY KEY,
 domain TEXT NOT NULL,
 requested_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 published_at TEXT NOT NULL,
 total_rows INTEGER NOT NULL CHECK (total_rows > 0),
 selected_rows INTEGER NOT NULL CHECK (selected_rows BETWEEN 0 AND 5000),
 batches INTEGER NOT NULL CHECK (batches >= 0),
 baseline_rows INTEGER NOT NULL CHECK (baseline_rows > 0),
 min_first_run INTEGER NOT NULL DEFAULT 10 CHECK (min_first_run > 0),
 -- observed_at is this run's own "response read" clock, not an upstream file
 -- mtime: it lands at/after requested_at, same lesson as coupon_feed_runs.
 CHECK (requested_at <= received_at AND observed_at <= received_at AND received_at <= published_at)
);
