-- Anonymous counts only; no IP, device, visitor or session columns.
CREATE TABLE IF NOT EXISTS coupon_survival_rollup (
 platform TEXT NOT NULL,
 coupon_id TEXT NOT NULL,
 bucket_at INTEGER NOT NULL,
 rapid_recopy_bounce INTEGER NOT NULL DEFAULT 0 CHECK (rapid_recopy_bounce >= 0),
 PRIMARY KEY(platform, coupon_id, bucket_at)
);
CREATE INDEX IF NOT EXISTS coupon_survival_window ON coupon_survival_rollup(bucket_at);
