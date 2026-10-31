CREATE TABLE IF NOT EXISTS coupon_snapshots (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 created_at TEXT NOT NULL,
 status TEXT NOT NULL,
 records INTEGER NOT NULL,
 payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_runs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 started_at TEXT NOT NULL,
 finished_at TEXT NOT NULL,
 status TEXT NOT NULL,
 reason TEXT,
 records INTEGER NOT NULL
);

-- Only reviewed, exact Tiki product/seller identities belong in this registry.
-- No production products or prices are seeded by this migration.
CREATE TABLE IF NOT EXISTS tiki_products (
 product_id TEXT NOT NULL,
 spid TEXT NOT NULL,
 baseline TEXT NOT NULL CHECK (json_valid(baseline)),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
 last_attempt_at TEXT,
 PRIMARY KEY (product_id, spid)
);

CREATE TABLE IF NOT EXISTS price_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 product_id TEXT NOT NULL,
 spid TEXT NOT NULL,
 requested_at TEXT NOT NULL,
 received_at TEXT,
 observed_at TEXT,
 source_url TEXT,
 source_date TEXT,
 source_age_seconds INTEGER,
 expires_at TEXT,
 seller TEXT CHECK (seller IS NULL OR json_valid(seller)),
 price_vnd INTEGER,
 listing_price_vnd INTEGER,
 status TEXT NOT NULL CHECK (status IN ('PUBLISHED', 'HELD')),
 reason TEXT,
 CHECK ((status = 'HELD' AND reason IS NOT NULL) OR
  (status = 'PUBLISHED' AND reason IS NULL AND price_vnd IS NOT NULL AND listing_price_vnd IS NOT NULL AND price_vnd > 0 AND listing_price_vnd >= price_vnd
   AND received_at IS NOT NULL AND observed_at IS NOT NULL AND seller IS NOT NULL
   AND source_date IS NOT NULL AND expires_at IS NOT NULL AND expires_at > observed_at))
);
CREATE INDEX IF NOT EXISTS price_history_product ON price_history (product_id, spid, status, id DESC);

-- Latest attempt, including HELD: a failed refresh never exposes the old price.
CREATE TABLE IF NOT EXISTS prices (
 product_id TEXT NOT NULL,
 spid TEXT NOT NULL,
 history_id INTEGER NOT NULL REFERENCES price_history(id),
 requested_at TEXT NOT NULL,
 received_at TEXT,
 observed_at TEXT,
 source_url TEXT,
 source_date TEXT,
 source_age_seconds INTEGER,
 expires_at TEXT,
 seller TEXT CHECK (seller IS NULL OR json_valid(seller)),
 price_vnd INTEGER,
 listing_price_vnd INTEGER,
 status TEXT NOT NULL CHECK (status IN ('PUBLISHED', 'HELD')),
 reason TEXT,
 PRIMARY KEY (product_id, spid),
 CHECK ((status = 'HELD' AND reason IS NOT NULL AND price_vnd IS NULL AND listing_price_vnd IS NULL) OR
  (status = 'PUBLISHED' AND reason IS NULL AND price_vnd IS NOT NULL AND listing_price_vnd IS NOT NULL AND price_vnd > 0 AND listing_price_vnd >= price_vnd
   AND received_at IS NOT NULL AND observed_at IS NOT NULL AND seller IS NOT NULL
   AND source_date IS NOT NULL AND expires_at IS NOT NULL AND expires_at > observed_at))
);

CREATE VIEW IF NOT EXISTS current_tiki_prices AS
 SELECT p.* FROM prices p JOIN tiki_products t USING (product_id, spid)
 WHERE t.enabled = 1 AND p.status = 'PUBLISHED'
 AND julianday(p.expires_at) > julianday('now');
