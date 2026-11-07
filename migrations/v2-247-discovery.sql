-- Bounded, verified imports only. Expiry is checked again by the Worker on read.
CREATE TABLE IF NOT EXISTS discovery_records (
 id TEXT PRIMARY KEY,
 bucket_key TEXT NOT NULL CHECK (bucket_key IN ('books','coffee_offers','cinema_dn','events_dn','cross_sell','book_coupons')),
 status TEXT NOT NULL CHECK (status IN ('AVAILABLE','HELD')),
 observed_at TEXT NOT NULL,
 expires_at TEXT NOT NULL CHECK (expires_at > observed_at),
 source_url TEXT NOT NULL,
 payload TEXT NOT NULL CHECK (json_valid(payload)),
 redirect_witness TEXT CHECK (redirect_witness IS NULL OR json_valid(redirect_witness))
);
CREATE INDEX IF NOT EXISTS discovery_bucket_expiry ON discovery_records(bucket_key, status, expires_at);
