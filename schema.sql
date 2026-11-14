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

-- V2-46: private staging; only the final INSERT publishes a complete feed run.
-- The existing worker and public registry/view are not changed.
CREATE TABLE IF NOT EXISTS price_feed_stage (
 run_id TEXT NOT NULL,
 batch_no INTEGER NOT NULL CHECK (batch_no >= 0),
 payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'array'),
 PRIMARY KEY (run_id, batch_no)
);

CREATE TABLE IF NOT EXISTS price_feed_runs (
 run_id TEXT PRIMARY KEY,
 requested_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 published_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 total_rows INTEGER NOT NULL CHECK (total_rows > 0),
 selected_rows INTEGER NOT NULL CHECK (selected_rows BETWEEN 1 AND 5000),
 batches INTEGER NOT NULL CHECK (batches > 0),
 baseline_rows INTEGER NOT NULL CHECK (baseline_rows > 0),
 CHECK (observed_at <= requested_at AND requested_at <= received_at AND received_at <= published_at
  AND published_at < expires_at AND julianday(expires_at) <= julianday(observed_at) + 1.5)
);

CREATE VIEW IF NOT EXISTS price_feed_candidates AS
 SELECT s.run_id, json_extract(j.value, '$.product_id') AS product_id,
 json_extract(j.value, '$.spid') AS spid, json_extract(j.value, '$.price_vnd') AS price_vnd,
 json_extract(j.value, '$.listing_price_vnd') AS listing_price_vnd,
 json_extract(j.value, '$.seller') AS seller
 FROM price_feed_stage s, json_each(s.payload) j;

CREATE TRIGGER IF NOT EXISTS publish_price_feed AFTER INSERT ON price_feed_runs BEGIN
 SELECT CASE WHEN NEW.total_rows * 2 < COALESCE((SELECT total_rows FROM price_feed_runs
  WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 1), NEW.baseline_rows)
  THEN RAISE(ABORT, 'FEED_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM price_feed_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM price_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  OR (SELECT COUNT(DISTINCT spid) FROM price_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  THEN RAISE(ABORT, 'FEED_STAGE_INCOMPLETE') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM price_feed_candidates c JOIN prices p USING (product_id, spid)
  WHERE c.run_id = NEW.run_id AND (p.requested_at > NEW.requested_at OR p.observed_at > NEW.observed_at))
  THEN RAISE(ABORT, 'FEED_OUT_OF_ORDER') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM price_feed_candidates c JOIN tiki_products t USING (spid)
  WHERE c.run_id = NEW.run_id AND t.product_id != c.product_id)
  THEN RAISE(ABORT, 'FEED_PRODUCT_MISMATCH') END;

 INSERT INTO price_history (product_id, spid, requested_at, received_at, observed_at, source_url,
  source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
 SELECT c.product_id, c.spid, NEW.requested_at, NEW.received_at, NEW.observed_at,
  'http://datafeed.accesstrade.me/tiki.vn.csv', NEW.observed_at,
  CAST((julianday(NEW.received_at) - julianday(NEW.observed_at)) * 86400 AS INTEGER),
  NEW.expires_at, c.seller, c.price_vnd, c.listing_price_vnd, 'PUBLISHED', NULL
 FROM price_feed_candidates c WHERE c.run_id = NEW.run_id
 AND NOT EXISTS (SELECT 1 FROM price_history h WHERE h.id = (SELECT id FROM price_history
  WHERE product_id = c.product_id AND spid = c.spid AND status = 'PUBLISHED' ORDER BY id DESC LIMIT 1)
  AND h.price_vnd = c.price_vnd AND h.listing_price_vnd = c.listing_price_vnd);

 INSERT INTO prices (product_id, spid, history_id, requested_at, received_at, observed_at, source_url,
  source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
 SELECT c.product_id, c.spid, (SELECT id FROM price_history WHERE product_id = c.product_id
  AND spid = c.spid AND status = 'PUBLISHED' ORDER BY id DESC LIMIT 1),
  NEW.requested_at, NEW.received_at, NEW.observed_at, 'http://datafeed.accesstrade.me/tiki.vn.csv',
  NEW.observed_at, CAST((julianday(NEW.received_at) - julianday(NEW.observed_at)) * 86400 AS INTEGER),
  NEW.expires_at, c.seller, c.price_vnd, c.listing_price_vnd, 'PUBLISHED', NULL
 FROM price_feed_candidates c WHERE c.run_id = NEW.run_id
 ON CONFLICT (product_id, spid) DO UPDATE SET history_id = excluded.history_id,
  requested_at = excluded.requested_at, received_at = excluded.received_at, observed_at = excluded.observed_at,
  source_url = excluded.source_url, source_date = excluded.source_date, source_age_seconds = excluded.source_age_seconds,
  expires_at = excluded.expires_at, seller = excluded.seller, price_vnd = excluded.price_vnd,
  listing_price_vnd = excluded.listing_price_vnd, status = excluded.status, reason = excluded.reason;

 DELETE FROM price_feed_stage WHERE run_id = NEW.run_id;
END;

-- V2-47: private staging for Shopee coupons; publish replaces the whole
-- current set each run, since coupons rotate/expire unlike stable Tiki spids.
CREATE TABLE IF NOT EXISTS coupon_feed_stage (
 run_id TEXT NOT NULL,
 batch_no INTEGER NOT NULL CHECK (batch_no >= 0),
 payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'array'),
 PRIMARY KEY (run_id, batch_no)
);

CREATE TABLE IF NOT EXISTS coupon_feed_runs (
 run_id TEXT PRIMARY KEY,
 requested_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 published_at TEXT NOT NULL,
 total_rows INTEGER NOT NULL CHECK (total_rows > 0),
 selected_rows INTEGER NOT NULL CHECK (selected_rows BETWEEN 0 AND 5000),
 batches INTEGER NOT NULL CHECK (batches >= 0),
 baseline_rows INTEGER NOT NULL CHECK (baseline_rows > 0),
 min_first_run INTEGER NOT NULL DEFAULT 1000 CHECK (min_first_run > 0),
 -- observed_at is this run's own "response read" clock (src/accesstrade.js get()),
 -- not an upstream file mtime like price_feed_runs: it lands at/after requested_at.
 CHECK (requested_at <= received_at AND observed_at <= received_at AND received_at <= published_at)
);

CREATE TABLE IF NOT EXISTS coupon_feed_shopee (
 id TEXT PRIMARY KEY,
 code TEXT NOT NULL,
 merchant TEXT NOT NULL DEFAULT 'shopee',
 title TEXT NOT NULL,
 description TEXT,
 minimum_spend INTEGER,
 discount_value INTEGER,
 discount_percentage INTEGER,
 max_value INTEGER,
 source_url TEXT,
 affiliate_url TEXT,
 scope TEXT NOT NULL DEFAULT 'toan_san' CHECK (scope IN ('toan_san', 'shop')),
 shop_id TEXT,
 observed_at TEXT NOT NULL,
 expires_at TEXT,
 expiry_known INTEGER NOT NULL DEFAULT 1 CHECK (expiry_known IN (0, 1)),
 run_id TEXT NOT NULL
);

CREATE VIEW IF NOT EXISTS coupon_feed_candidates AS
 SELECT s.run_id, json_extract(j.value, '$.id') AS id, json_extract(j.value, '$.code') AS code
 FROM coupon_feed_stage s, json_each(s.payload) j;

CREATE TRIGGER IF NOT EXISTS publish_coupon_feed AFTER INSERT ON coupon_feed_runs BEGIN
 -- baseline_rows is an absolute floor no run may go below, regardless of recent history.
 SELECT CASE WHEN NEW.total_rows < NEW.baseline_rows THEN RAISE(ABORT, 'COUPON_BELOW_BASELINE') END;
 -- Comparing only to the single last run lets a creeping decline (each step
 -- just under half of the one before it) pass every time; MAX of the last 7
 -- prior runs catches that instead. The very first run has nothing to compare
 -- against, so it instead needs a minimum absolute size.
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM coupon_feed_runs WHERE run_id != NEW.run_id)
  AND NEW.selected_rows < NEW.min_first_run THEN RAISE(ABORT, 'COUPON_FIRST_RUN_TOO_SMALL') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM coupon_feed_runs WHERE run_id != NEW.run_id)
  AND NEW.total_rows * 2 < (SELECT MAX(total_rows) FROM
   (SELECT total_rows FROM coupon_feed_runs WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 7))
  THEN RAISE(ABORT, 'COUPON_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM coupon_feed_runs WHERE run_id != NEW.run_id)
  AND NEW.selected_rows * 2 < (SELECT MAX(selected_rows) FROM
   (SELECT selected_rows FROM coupon_feed_runs WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 7))
  THEN RAISE(ABORT, 'COUPON_SELECTED_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM coupon_feed_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM coupon_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  OR (SELECT COUNT(DISTINCT id) FROM coupon_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  THEN RAISE(ABORT, 'COUPON_STAGE_INCOMPLETE') END;

 -- A coupon absent from this run's candidates has rotated out: drop it.
 DELETE FROM coupon_feed_shopee WHERE merchant = 'shopee'
  AND id NOT IN (SELECT id FROM coupon_feed_candidates WHERE run_id = NEW.run_id);

 INSERT INTO coupon_feed_shopee (id, code, merchant, title, description, minimum_spend,
  discount_value, discount_percentage, max_value, source_url, affiliate_url, scope, shop_id,
  observed_at, expires_at, expiry_known, run_id)
 SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.code'), 'shopee',
  json_extract(j.value, '$.title'), json_extract(j.value, '$.description'),
  json_extract(j.value, '$.minimum_spend'), json_extract(j.value, '$.discount_value'),
  json_extract(j.value, '$.discount_percentage'), json_extract(j.value, '$.max_value'),
  json_extract(j.value, '$.source_url'), json_extract(j.value, '$.affiliate_url'),
  json_extract(j.value, '$.scope'), json_extract(j.value, '$.shop_id'),
  json_extract(j.value, '$.observed_at'), json_extract(j.value, '$.expires_at'),
  json_extract(j.value, '$.expiry_known'), NEW.run_id
 FROM coupon_feed_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id
 ON CONFLICT (id) DO UPDATE SET code = excluded.code, title = excluded.title, description = excluded.description,
  minimum_spend = excluded.minimum_spend, discount_value = excluded.discount_value,
  discount_percentage = excluded.discount_percentage, max_value = excluded.max_value,
  source_url = excluded.source_url, affiliate_url = excluded.affiliate_url,
  scope = excluded.scope, shop_id = excluded.shop_id,
  observed_at = excluded.observed_at, expires_at = excluded.expires_at,
  expiry_known = excluded.expiry_known, run_id = excluded.run_id;

 -- Clear this run's own stage, and any orphaned stage rows left behind by a
 -- run that staged batches but never reached this final INSERT.
 DELETE FROM coupon_feed_stage WHERE run_id = NEW.run_id OR run_id NOT IN (SELECT run_id FROM coupon_feed_runs);
END;

-- V2-48: deal feed per domain (Shopee/CellphoneS/Lazada datafeeds). Lazada
-- alone has 1,055,719 rows and is paginated with a deliberate per-run cap, so
-- publish here is upsert-only: a deal absent from this run's scanned slice is
-- never deleted, since most runs only ever see part of the catalog.
CREATE TABLE IF NOT EXISTS deal_feed_stage (
 run_id TEXT NOT NULL,
 batch_no INTEGER NOT NULL CHECK (batch_no >= 0),
 payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'array'),
 PRIMARY KEY (run_id, batch_no)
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
CREATE INDEX IF NOT EXISTS deal_history_product ON deal_history (domain, product_id, id DESC);

CREATE VIEW IF NOT EXISTS deal_feed_candidates AS
 SELECT s.run_id, json_extract(j.value, '$.domain') AS domain, json_extract(j.value, '$.product_id') AS product_id,
  json_extract(j.value, '$.price_vnd') AS price_vnd, json_extract(j.value, '$.discount_rate') AS discount_rate
 FROM deal_feed_stage s, json_each(s.payload) j;

CREATE TRIGGER IF NOT EXISTS publish_deal_feed AFTER INSERT ON deal_feed_runs BEGIN
 SELECT CASE WHEN NEW.total_rows < NEW.baseline_rows THEN RAISE(ABORT, 'DEAL_BELOW_BASELINE') END;
 -- Comparing only to the single last run per domain lets a creeping decline
 -- pass every time; MAX of the last 7 runs for this domain catches that. The
 -- first run per domain instead needs a minimum absolute size.
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain)
  AND NEW.selected_rows < NEW.min_first_run THEN RAISE(ABORT, 'DEAL_FIRST_RUN_TOO_SMALL') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain)
  AND NEW.total_rows * 2 < (SELECT MAX(total_rows) FROM
   (SELECT total_rows FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain ORDER BY rowid DESC LIMIT 7))
  THEN RAISE(ABORT, 'DEAL_ROWS_BELOW_HALF') END;
-- 14/11 migration (docs/migration-deal-feed-trigger-rotation.sql; rollback docs/rollback-deal-feed-trigger.sql): the SQL keeps only an absolute floor; the job-side gate checks density.
 SELECT CASE WHEN NEW.selected_rows < 10 AND EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain AND selected_rows >= 20)
  THEN RAISE(ABORT, 'DEAL_SELECTED_ROWS_BELOW_FLOOR') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM deal_feed_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM deal_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  THEN RAISE(ABORT, 'DEAL_STAGE_INCOMPLETE') END;

 INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id)
 SELECT c.domain, c.product_id, c.price_vnd, c.discount_rate, NEW.observed_at, NEW.run_id
 FROM deal_feed_candidates c WHERE c.run_id = NEW.run_id
 AND NOT EXISTS (SELECT 1 FROM deal_feed d WHERE d.domain = c.domain AND d.product_id = c.product_id
  AND d.price_vnd = c.price_vnd AND d.discount_rate = c.discount_rate);

 INSERT INTO deal_feed (domain, product_id, merchant, name, category, price_vnd, listing_price_vnd, discount_rate,
  campaign, promotion, image, affiliate_url, source_updated_at, observed_at, run_id)
 SELECT json_extract(j.value, '$.domain'), json_extract(j.value, '$.product_id'), json_extract(j.value, '$.merchant'),
  json_extract(j.value, '$.name'), json_extract(j.value, '$.category'), json_extract(j.value, '$.price_vnd'),
  json_extract(j.value, '$.listing_price_vnd'), json_extract(j.value, '$.discount_rate'), json_extract(j.value, '$.campaign'),
  json_extract(j.value, '$.promotion'), json_extract(j.value, '$.image'), json_extract(j.value, '$.affiliate_url'),
  json_extract(j.value, '$.source_updated_at'), NEW.observed_at, NEW.run_id
 FROM deal_feed_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id
 ON CONFLICT (domain, product_id) DO UPDATE SET merchant = excluded.merchant, name = excluded.name,
  category = excluded.category, price_vnd = excluded.price_vnd, listing_price_vnd = excluded.listing_price_vnd,
  discount_rate = excluded.discount_rate, campaign = excluded.campaign, promotion = excluded.promotion,
  image = excluded.image, affiliate_url = excluded.affiliate_url, source_updated_at = excluded.source_updated_at,
  observed_at = excluded.observed_at, run_id = excluded.run_id;

 -- Clear this run's own stage, and any orphaned stage rows left behind by a
 -- run that staged batches but never reached this final INSERT.
 DELETE FROM deal_feed_stage WHERE run_id = NEW.run_id OR run_id NOT IN (SELECT run_id FROM deal_feed_runs);
END;

-- V2-60: rotating Shopee catalog for shops with current coupons. Private
-- staging and the scan cursor publish together; unseen slices stay intact.
CREATE TABLE IF NOT EXISTS shopee_shop_items_stage (
 run_id TEXT NOT NULL,
 batch_no INTEGER NOT NULL CHECK (batch_no >= 0),
 payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'array'),
 PRIMARY KEY (run_id, batch_no)
);

CREATE TABLE IF NOT EXISTS shopee_shop_items_runs (
 run_id TEXT PRIMARY KEY,
 parent_run_id TEXT,
 requested_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 published_at TEXT NOT NULL,
 start_page INTEGER NOT NULL CHECK (start_page > 0),
 max_pages INTEGER NOT NULL CHECK (max_pages BETWEEN 1 AND 100),
 next_page INTEGER NOT NULL CHECK (next_page > 0),
 total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
 matched_rows INTEGER NOT NULL CHECK (matched_rows BETWEEN 0 AND total_rows),
 selected_rows INTEGER NOT NULL CHECK (selected_rows BETWEEN 0 AND 5000 AND selected_rows <= matched_rows),
 batches INTEGER NOT NULL CHECK (batches >= 0),
 CHECK (observed_at <= received_at AND requested_at <= received_at AND received_at <= published_at),
 CHECK (julianday(observed_at) IS NOT NULL AND julianday(published_at) IS NOT NULL)
);

-- Separate metadata keeps existing run rows and their column layout intact.
-- No metadata means the legacy contiguous scan / 30-item selection policy.
CREATE TABLE IF NOT EXISTS shopee_shop_items_scans (
 run_id TEXT PRIMARY KEY,
 policy TEXT NOT NULL CHECK (length(trim(policy)) > 0),
 pages TEXT NOT NULL CHECK (json_valid(pages) AND json_type(pages) = 'array' AND json_array_length(pages) > 0)
);

CREATE TABLE IF NOT EXISTS shopee_shop_items (
 shop_id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 shop_name TEXT NOT NULL,
 name TEXT NOT NULL,
 price_vnd INTEGER NOT NULL CHECK (typeof(price_vnd) = 'integer' AND price_vnd > 0),
 image TEXT NOT NULL,
 source_url TEXT NOT NULL,
 affiliate_url TEXT NOT NULL,
 source_updated_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 run_id TEXT NOT NULL,
 PRIMARY KEY (shop_id, product_id),
 CHECK (julianday(source_updated_at) IS NOT NULL AND julianday(observed_at) IS NOT NULL
  AND julianday(source_updated_at) <= julianday(observed_at))
);

CREATE VIEW IF NOT EXISTS shopee_shop_items_candidates AS
 SELECT s.run_id, j.value AS payload, json_extract(j.value, '$.shop_id') AS shop_id,
 json_extract(j.value, '$.product_id') AS product_id
 FROM shopee_shop_items_stage s, json_each(s.payload) j;

-- V2-129: indexed probes in the publication trigger, without changing tables.
CREATE INDEX IF NOT EXISTS shopee_items_coupon_shop ON coupon_feed_shopee (shop_id, merchant, scope);
CREATE INDEX IF NOT EXISTS shopee_items_runs_window ON shopee_shop_items_runs (start_page, max_pages);
CREATE INDEX IF NOT EXISTS shopee_items_source_age ON shopee_shop_items (julianday(source_updated_at));

-- This is the read surface for later matching. Rows age out even when the
-- job stops running; unknown-expiry coupons still need a recent observation.
CREATE VIEW IF NOT EXISTS current_shopee_shop_items AS
 SELECT i.* FROM shopee_shop_items i
 WHERE julianday(i.source_updated_at) BETWEEN julianday('now') - 3 AND julianday('now')
 AND julianday(i.observed_at) <= julianday('now')
 AND EXISTS (SELECT 1 FROM coupon_feed_shopee c WHERE c.shop_id = i.shop_id
  AND c.merchant = 'shopee' AND c.scope = 'shop' AND length(trim(c.code)) > 0
  AND julianday(c.observed_at) BETWEEN julianday('now') - 3 AND julianday('now')
  AND ((c.expiry_known = 0 AND c.expires_at IS NULL) OR julianday(c.expires_at) > julianday('now')));

-- Reapplying the schema upgrades this fuse on databases with legacy runs.
DROP TRIGGER IF EXISTS publish_shopee_shop_items;
CREATE TRIGGER publish_shopee_shop_items AFTER INSERT ON shopee_shop_items_runs BEGIN
 -- The same parent can only publish once, including concurrent empty scans.
 SELECT CASE WHEN NEW.parent_run_id IS NOT (SELECT run_id FROM shopee_shop_items_runs
  WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 1)
  THEN RAISE(ABORT, 'SHOP_ITEMS_OUT_OF_ORDER') END;
 SELECT CASE WHEN NEW.requested_at < COALESCE((SELECT requested_at FROM shopee_shop_items_runs
  WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 1), NEW.requested_at)
  THEN RAISE(ABORT, 'SHOP_ITEMS_OUT_OF_ORDER') END;
 -- Match policy and actual pages, including early stops and spread strides.
 -- NULL metadata only matches other legacy runs, never the new 8-item cap.
 SELECT CASE WHEN NEW.total_rows * 2 < COALESCE((SELECT MAX(total_rows) FROM
  (SELECT r.total_rows FROM shopee_shop_items_runs r LEFT JOIN shopee_shop_items_scans s ON s.run_id = r.run_id
   WHERE r.run_id != NEW.run_id AND r.start_page = NEW.start_page AND r.max_pages = NEW.max_pages
   AND s.policy IS (SELECT policy FROM shopee_shop_items_scans WHERE run_id = NEW.run_id)
   AND s.pages IS (SELECT pages FROM shopee_shop_items_scans WHERE run_id = NEW.run_id)
   ORDER BY r.rowid DESC LIMIT 7)), 0)
  THEN RAISE(ABORT, 'SHOP_ITEMS_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN NEW.selected_rows * 2 < COALESCE((SELECT MAX(selected_rows) FROM
  (SELECT r.selected_rows FROM shopee_shop_items_runs r LEFT JOIN shopee_shop_items_scans s ON s.run_id = r.run_id
   WHERE r.run_id != NEW.run_id AND r.start_page = NEW.start_page AND r.max_pages = NEW.max_pages
   AND s.policy IS (SELECT policy FROM shopee_shop_items_scans WHERE run_id = NEW.run_id)
   AND s.pages IS (SELECT pages FROM shopee_shop_items_scans WHERE run_id = NEW.run_id)
   ORDER BY r.rowid DESC LIMIT 7)), 0)
  THEN RAISE(ABORT, 'SHOP_ITEMS_SELECTED_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN (NEW.matched_rows > 0 AND NEW.selected_rows = 0)
  OR (SELECT COUNT(*) FROM shopee_shop_items_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM shopee_shop_items_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  OR (SELECT COUNT(*) FROM (SELECT shop_id, product_id FROM shopee_shop_items_candidates
   WHERE run_id = NEW.run_id GROUP BY shop_id, product_id)) != NEW.selected_rows
  THEN RAISE(ABORT, 'SHOP_ITEMS_STAGE_INCOMPLETE') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM shopee_shop_items_candidates i WHERE i.run_id = NEW.run_id
  AND (julianday(json_extract(i.payload, '$.source_updated_at')) IS NULL
   OR julianday(json_extract(i.payload, '$.source_updated_at')) < julianday(NEW.published_at) - 3
   OR julianday(json_extract(i.payload, '$.observed_at')) > julianday(NEW.received_at)
   OR NOT EXISTS (SELECT 1 FROM coupon_feed_shopee c WHERE c.shop_id = i.shop_id
    AND c.merchant = 'shopee' AND c.scope = 'shop' AND length(trim(c.code)) > 0
    AND julianday(c.observed_at) BETWEEN julianday(NEW.published_at) - 3 AND julianday(NEW.published_at)
    AND ((c.expiry_known = 0 AND c.expires_at IS NULL) OR julianday(c.expires_at) > julianday(NEW.published_at)))))
  THEN RAISE(ABORT, 'SHOP_ITEMS_SOURCE_OR_SHOP_EXPIRED') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM shopee_shop_items_candidates c JOIN shopee_shop_items i
  ON i.shop_id = c.shop_id AND i.product_id = c.product_id WHERE c.run_id = NEW.run_id
  AND (i.source_updated_at > json_extract(c.payload, '$.source_updated_at')
   OR i.observed_at > json_extract(c.payload, '$.observed_at')))
  THEN RAISE(ABORT, 'SHOP_ITEMS_OUT_OF_ORDER') END;

 INSERT INTO shopee_shop_items (shop_id, product_id, shop_name, name, price_vnd, image, source_url,
  affiliate_url, source_updated_at, observed_at, run_id)
 SELECT shop_id, product_id, json_extract(payload, '$.shop_name'), json_extract(payload, '$.name'),
  json_extract(payload, '$.price_vnd'), json_extract(payload, '$.image'), json_extract(payload, '$.source_url'),
  json_extract(payload, '$.affiliate_url'), json_extract(payload, '$.source_updated_at'),
  json_extract(payload, '$.observed_at'), NEW.run_id
 FROM shopee_shop_items_candidates WHERE run_id = NEW.run_id
 ON CONFLICT (shop_id, product_id) DO UPDATE SET shop_name = excluded.shop_name, name = excluded.name,
  price_vnd = excluded.price_vnd, image = excluded.image, source_url = excluded.source_url,
  affiliate_url = excluded.affiliate_url, source_updated_at = excluded.source_updated_at,
  observed_at = excluded.observed_at, run_id = excluded.run_id;

 DELETE FROM shopee_shop_items WHERE julianday(source_updated_at) < julianday(NEW.published_at) - 3;
 DELETE FROM shopee_shop_items_stage WHERE run_id = NEW.run_id;
END;

-- V2-73: private AccessTrade revenue. Only aggregates ever reach D1.
-- Money is exact integer hundredths of VND; derived VND columns ease reporting.
CREATE TABLE IF NOT EXISTS revenue_daily (
 day TEXT NOT NULL CHECK (date(day) IS NOT NULL AND date(day) = day),
 merchant TEXT NOT NULL CHECK (length(merchant) BETWEEN 1 AND 120),
 campaign_id TEXT NOT NULL CHECK (length(campaign_id) BETWEEN 1 AND 120),
 status TEXT NOT NULL CHECK (length(status) BETWEEN 1 AND 120),
 orders INTEGER NOT NULL CHECK (typeof(orders) = 'integer' AND orders > 0),
 order_value_minor INTEGER NOT NULL CHECK (typeof(order_value_minor) = 'integer' AND order_value_minor BETWEEN 0 AND 9007199254740991),
 commission_minor INTEGER NOT NULL CHECK (typeof(commission_minor) = 'integer' AND commission_minor BETWEEN 0 AND 9007199254740991),
 order_value_vnd REAL GENERATED ALWAYS AS (order_value_minor / 100.0) VIRTUAL,
 commission_vnd REAL GENERATED ALWAYS AS (commission_minor / 100.0) VIRTUAL,
 observed_at TEXT NOT NULL,
 source_url TEXT NOT NULL CHECK (source_url = 'https://api.accesstrade.vn/v1/transactions'),
 run_id TEXT NOT NULL,
 PRIMARY KEY (day, merchant, campaign_id, status)
);

CREATE TABLE IF NOT EXISTS revenue_stage (
 run_id TEXT NOT NULL,
 batch_no INTEGER NOT NULL CHECK (batch_no >= 0),
 payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'array'),
 PRIMARY KEY (run_id, batch_no)
);

CREATE TABLE IF NOT EXISTS revenue_runs (
 run_id TEXT PRIMARY KEY,
 parent_run_id TEXT,
 requested_at TEXT NOT NULL,
 received_at TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 published_at TEXT NOT NULL,
 from_day TEXT NOT NULL,
 to_day TEXT NOT NULL,
 total_orders INTEGER NOT NULL CHECK (total_orders >= 0),
 aggregate_rows INTEGER NOT NULL CHECK (aggregate_rows >= 0),
 batches INTEGER NOT NULL CHECK (batches >= 0),
 source_url TEXT NOT NULL CHECK (source_url = 'https://api.accesstrade.vn/v1/transactions'),
 CHECK (date(from_day) IS NOT NULL AND date(to_day) IS NOT NULL
  AND date(from_day) = from_day AND date(to_day) = to_day
  AND julianday(to_day) - julianday(from_day) = 6),
 CHECK (julianday(requested_at) IS NOT NULL AND julianday(observed_at) IS NOT NULL
  AND julianday(received_at) IS NOT NULL AND julianday(published_at) IS NOT NULL
  AND requested_at <= observed_at AND observed_at <= received_at AND received_at <= published_at)
);

CREATE TRIGGER IF NOT EXISTS publish_revenue AFTER INSERT ON revenue_runs BEGIN
 SELECT CASE WHEN NEW.parent_run_id IS NOT (SELECT run_id FROM revenue_runs
  WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 1)
  OR NEW.requested_at < COALESCE((SELECT requested_at FROM revenue_runs
   WHERE run_id != NEW.run_id ORDER BY rowid DESC LIMIT 1), NEW.requested_at)
  THEN RAISE(ABORT, 'REVENUE_OUT_OF_ORDER') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM revenue_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM revenue_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id) != NEW.aggregate_rows
  OR (SELECT COALESCE(SUM(json_extract(j.value, '$.orders')), 0)
   FROM revenue_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id) != NEW.total_orders
  THEN RAISE(ABORT, 'REVENUE_STAGE_INCOMPLETE') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM revenue_stage s, json_each(s.payload) j
  WHERE s.run_id = NEW.run_id AND (json_extract(j.value, '$.day') NOT BETWEEN NEW.from_day AND NEW.to_day
   OR json_type(j.value, '$.day') IS NOT 'text'))
  THEN RAISE(ABORT, 'REVENUE_OUTSIDE_WINDOW') END;

 -- Replace the complete seven-day snapshot atomically. This removes vanished
 -- status groups (pending -> approved) and makes retries non-additive.
 DELETE FROM revenue_daily WHERE day BETWEEN NEW.from_day AND NEW.to_day;
 INSERT INTO revenue_daily (day, merchant, campaign_id, status, orders, order_value_minor,
  commission_minor, observed_at, source_url, run_id)
 SELECT json_extract(j.value, '$.day'), json_extract(j.value, '$.merchant'),
  json_extract(j.value, '$.campaign_id'), json_extract(j.value, '$.status'), json_extract(j.value, '$.orders'),
  json_extract(j.value, '$.order_value_minor'), json_extract(j.value, '$.commission_minor'),
  NEW.observed_at, NEW.source_url, NEW.run_id
 FROM revenue_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id;
 DELETE FROM revenue_stage WHERE run_id = NEW.run_id;
END;

-- V2-49: additive PDP catalog; legacy feed tables/triggers stay unchanged.
-- Safe to reapply. No backfill or invented offers, reviews, stock or expiry.
-- Feed jobs compile the last 10 price observations, matching offers and up to
-- 5 coupons into pdp_payload_json before writing; the Worker must not join them.
-- PDP cache miss: SELECT pdp_payload_json FROM catalog_items WHERE id = ?;
-- Expected D1 rows_read = 1 for an existing id (0 D1 reads on an edge cache hit).
-- WITHOUT ROWID stores the payload at the text primary key, avoiding a second
-- index-to-table lookup. SQLite plans verify access, not live D1 billing.
CREATE TABLE IF NOT EXISTS catalog_items (
 id TEXT PRIMARY KEY NOT NULL,
 platform TEXT NOT NULL,
 category TEXT,
 name TEXT,
 variant_key TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'HELD' CHECK (status IN ('PUBLISHED', 'HELD', 'HISTORICAL_REFERENCE')),
 price_vnd INTEGER CHECK (price_vnd IS NULL OR (typeof(price_vnd) = 'integer' AND price_vnd > 0)),
 listing_price_vnd INTEGER CHECK (listing_price_vnd IS NULL OR
  (typeof(listing_price_vnd) = 'integer' AND price_vnd IS NOT NULL AND listing_price_vnd >= price_vnd)),
 image TEXT,
 affiliate_url TEXT,
 source_url TEXT,
 observed_at TEXT CHECK (observed_at IS NULL OR julianday(observed_at) IS NOT NULL),
 expires_at TEXT CHECK (expires_at IS NULL OR julianday(expires_at) IS NOT NULL),
 updated_at TEXT NOT NULL CHECK (julianday(updated_at) IS NOT NULL),
 canonical_group_key TEXT,
 pdp_payload_json TEXT CHECK (pdp_payload_json IS NULL OR
  (json_valid(pdp_payload_json) AND json_type(pdp_payload_json) = 'object')),
 specs_json TEXT CHECK (specs_json IS NULL OR (json_valid(specs_json) AND json_type(specs_json) = 'array')),
 seller_json TEXT CHECK (seller_json IS NULL OR (json_valid(seller_json) AND json_type(seller_json) = 'object')),
 content_hash TEXT,
 CHECK (status != 'PUBLISHED' OR (name IS NOT NULL AND length(trim(name)) > 0
  AND price_vnd IS NOT NULL AND affiliate_url IS NOT NULL AND length(trim(affiliate_url)) > 0
  AND observed_at IS NOT NULL AND pdp_payload_json IS NOT NULL))
) WITHOUT ROWID;

-- These are genuinely covering for the card projection used in the tests;
-- the potentially large PDP/spec/seller blobs are deliberately not indexed.
CREATE INDEX IF NOT EXISTS idx_deals_feed ON catalog_items
 (status, platform, updated_at DESC, id, category, name, price_vnd,
  listing_price_vnd, image, affiliate_url, observed_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_deals_category_feed ON catalog_items
 (status, platform, category, updated_at DESC, id, name, price_vnd,
  listing_price_vnd, image, affiliate_url, observed_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_catalog_group ON catalog_items (canonical_group_key, platform, id);

-- Common coupon read surface for later feed jobs; no changes to coupon_feed_shopee.
-- end_at is the provider/conservative display cutoff, NULL when unknown;
-- it does not assert an exact expiry suitable for a countdown.
CREATE TABLE IF NOT EXISTS coupons (
 id TEXT PRIMARY KEY NOT NULL,
 platform TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'HELD' CHECK (status IN ('PUBLISHED', 'HELD', 'HISTORICAL_REFERENCE')),
 code TEXT,
 title TEXT,
 affiliate_url TEXT,
 observed_at TEXT CHECK (observed_at IS NULL OR julianday(observed_at) IS NOT NULL),
 end_at TEXT CHECK (end_at IS NULL OR julianday(end_at) IS NOT NULL),
 priority_score INTEGER NOT NULL DEFAULT 0,
 payload_json TEXT CHECK (payload_json IS NULL OR (json_valid(payload_json) AND json_type(payload_json) = 'object')),
 CHECK (status != 'PUBLISHED' OR (affiliate_url IS NOT NULL AND length(trim(affiliate_url)) > 0
  AND observed_at IS NOT NULL AND payload_json IS NOT NULL))
) WITHOUT ROWID;
-- Active query orders by end_at then priority_score; a range on end_at cannot
-- simultaneously serve a global priority-only sort without extra sorting.
CREATE INDEX IF NOT EXISTS idx_coupons_active ON coupons
 (status, platform, end_at, priority_score DESC, id, code, title, affiliate_url, observed_at);

-- Distinct from legacy Tiki price_history: accepts every platform via item_id.
-- Jobs append only on an observed price change, never on each page view.
-- Unknown listing prices stay NULL; source_url is provenance, not a buy link.
CREATE TABLE IF NOT EXISTS price_observations (
 id INTEGER PRIMARY KEY,
 item_id TEXT NOT NULL REFERENCES catalog_items(id),
 variant_key TEXT NOT NULL DEFAULT '',
 price_vnd INTEGER NOT NULL CHECK (typeof(price_vnd) = 'integer' AND price_vnd > 0),
 listing_price_vnd INTEGER CHECK (listing_price_vnd IS NULL OR
  (typeof(listing_price_vnd) = 'integer' AND listing_price_vnd >= price_vnd)),
 observed_at TEXT NOT NULL CHECK (julianday(observed_at) IS NOT NULL),
 source_kind TEXT NOT NULL CHECK (length(trim(source_kind)) > 0),
 source_url TEXT NOT NULL CHECK (length(trim(source_url)) > 0),
 UNIQUE (item_id, variant_key, observed_at, source_kind)
);
CREATE INDEX IF NOT EXISTS idx_price_observations_item ON price_observations
 (item_id, variant_key, observed_at DESC, price_vnd, listing_price_vnd, source_kind, source_url);
