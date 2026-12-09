-- Migration M2 (Gia trong live) + M5 (Ma live gan dung phien) cho Cloudflare D1 (SQLite)
-- Bam sat bang live_price (shop, item, price, at) va bo sung truong M5 + bac gia.
-- Chu y dinh muc D1 goi mien phi: 5.000.000 luot doc/ngay, 100.000 luot ghi/ngay.
-- Chi tao 2 chi muc thiet yeu tren live_price de han che he so ghi chi muc phu.

CREATE TABLE IF NOT EXISTS live_price (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  shop TEXT NOT NULL,
  shop_name TEXT,
  item TEXT NOT NULL,
  item_name TEXT,
  price INTEGER NOT NULL CHECK (price > 0),
  voucher_code TEXT,
  voucher_discount INTEGER NOT NULL DEFAULT 0 CHECK (voucher_discount >= 0),
  final_price INTEGER NOT NULL CHECK (final_price >= 0 AND final_price <= price),
  voucher_scope TEXT,
  prev_price INTEGER CHECK (prev_price IS NULL OR prev_price > 0),
  in_stock INTEGER CHECK (in_stock IS NULL OR in_stock IN (0, 1)),
  source TEXT NOT NULL,
  at TEXT NOT NULL
);

-- Phuc vu M2 doc cua so heartbeat va API /api/live/now theo phien dang live
CREATE INDEX IF NOT EXISTS idx_live_price_session_at
  ON live_price (session_id, at DESC);

-- Phuc vu M4 so gia live qua cac phien truoc cua cung gian hang
CREATE INDEX IF NOT EXISTS idx_live_price_shop_item_at
  ON live_price (shop, item, at DESC);

-- Bang phu M5: ma live / ma gian / ma an gan dung phien
CREATE TABLE IF NOT EXISTS live_voucher (
  session_id TEXT NOT NULL,
  code TEXT NOT NULL,
  platform TEXT NOT NULL,
  shop TEXT,
  scope TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('fixed', 'percent')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  max_discount INTEGER CHECK (max_discount IS NULL OR max_discount > 0),
  min_spend INTEGER NOT NULL DEFAULT 0 CHECK (min_spend >= 0),
  stackable INTEGER NOT NULL DEFAULT 0 CHECK (stackable IN (0, 1)),
  starts_at TEXT,
  expires_at TEXT,
  source TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, code)
);

CREATE INDEX IF NOT EXISTS idx_live_voucher_session_expires
  ON live_voucher (session_id, expires_at);
