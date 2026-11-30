-- 01/12 TDH: health deal_feed check scanned the whole table (julianday() defeats indexes): 474k rows/day = 42% of D1 reads.
-- ISO-8601 UTC strings sort correctly as text, so an index on observed_at answers ORDER BY observed_at DESC LIMIT 1 with ~1 row.
CREATE INDEX IF NOT EXISTS idx_deal_feed_observed_at ON deal_feed(observed_at);
