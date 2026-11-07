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
